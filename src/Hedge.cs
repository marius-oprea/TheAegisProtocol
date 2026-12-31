using System;
using System.Linq;
using cAlgo.API;
using cAlgo.API.Indicators;
using cAlgo.API.Internals;
using cAlgo.Indicators;

namespace cAlgo
{
    [Robot(TimeZone = TimeZones.UTC, AccessRights = AccessRights.None)]
    public class Hedge : Robot
    {
        // --- 1. STRATEGY SETTINGS ---
        [Parameter("Bollinger Period", DefaultValue = 20, Group = "Strategy")]
        public int BBPeriod { get; set; }

        [Parameter("Bollinger SD", DefaultValue = 2.0, Group = "Strategy")]
        public double BBDev { get; set; }

        [Parameter("ADX Max (Trend Filter)", DefaultValue = 25, Group = "Strategy")]
        public int AdxThreshold { get; set; }

        [Parameter("Max BB Width (ratio)", DefaultValue = 0.05, Group = "Strategy")]
        public double MaxBBWidth { get; set; }

        private int AdxPeriod = 14;
        private int AtrPeriod = 14;
        
        // --- 2. PROTECTED RISK PROFLE ---
        [Parameter("Risk Percent %", DefaultValue = 1.0, Group = "Strategy")] // Lowered safely to 1%
        public double RiskPercent { get; set; }

        [Parameter("Initial SL (xATR)", DefaultValue = 3.0, Group = "Strategy")]
        public double InitialSlAtr { get; set; }

        private BollingerBands _bb;
        private AverageTrueRange _atr;
        private DirectionalMovementSystem _adx;
        private string Label = "Hedge";
        
        private int _lastIndexTraded = -1;

        protected override void OnStart()
        {
            Label += "_" + TimeFrame.ToString() + "_" + Symbol.Name;
            _bb = Indicators.BollingerBands(Bars.ClosePrices, BBPeriod, BBDev, MovingAverageType.Simple);
            _atr = Indicators.AverageTrueRange(Bars, AtrPeriod, MovingAverageType.Simple);
            _adx = Indicators.DirectionalMovementSystem(Bars, AdxPeriod);
        }

        protected override void OnBarClosed()
        {
            // Process exits first using stable parameters
            ManageMeanReversionExits();

            if (_adx.ADX.Last(0) > AdxThreshold) return;
            
            // Check Bollinger Band Expansion Ratio to filter explosive breakouts
            double middle = _bb.Main.Last(0);
            double widthRatio = (_bb.Top.Last(0) - _bb.Bottom.Last(0)) / middle;
            if (widthRatio > MaxBBWidth) return;

            if (_lastIndexTraded == Bars.Count) return;

            double lowerBand = _bb.Bottom.Last(0);
            double upperBand = _bb.Top.Last(0);
            double lowPrice = Bars.LowPrices.Last(0);
            double highPrice = Bars.HighPrices.Last(0);

            var buyPositions = Positions.FindAll(Label, SymbolName, TradeType.Buy);
            var sellPositions = Positions.FindAll(Label, SymbolName, TradeType.Sell);

            if (lowPrice <= lowerBand && buyPositions.Length == 0)
            {
                _lastIndexTraded = Bars.Count;
                OpenTrade(TradeType.Buy);
            }
            if (highPrice >= upperBand && sellPositions.Length == 0)
            {
                _lastIndexTraded = Bars.Count;
                OpenTrade(TradeType.Sell);
            }
        }

        private void ManageMeanReversionExits()
        {
            double price = Bars.ClosePrices.Last(0);
            double middleBand = _bb.Main.Last(0);

            foreach (var pos in Positions.Where(x => x.Label == Label && x.SymbolName == SymbolName))
            {
                if (pos.TradeType == TradeType.Buy && price >= middleBand)
                {
                    pos.Close();
                }
                else if (pos.TradeType == TradeType.Sell && price <= middleBand)
                {
                    pos.Close();
                }
            }
        }

        private void OpenTrade(TradeType type)
        {
            double currentAtr = _atr.Result.Last(0);
            double slPips = (currentAtr * InitialSlAtr) / Symbol.PipSize;
            
            double riskAmount = Account.Balance * (RiskPercent / 100);
            double idealVolume = riskAmount / (slPips * Symbol.PipValue);
            
            double marginPerUnit = Symbol.GetEstimatedMargin(type, Symbol.VolumeInUnitsMin) / Symbol.VolumeInUnitsMin;
            double maxAffordable = (Account.FreeMargin * 0.99) / marginPerUnit;
            double finalRaw = Math.Min(idealVolume, maxAffordable);
            
            double volume = Symbol.NormalizeVolumeInUnits(finalRaw, RoundingMode.Down);

            if (volume >= Symbol.VolumeInUnitsMin)
            {
                if (volume > Symbol.VolumeInUnitsMax) volume = Symbol.VolumeInUnitsMax;
                ExecuteMarketOrder(type, SymbolName, volume, Label, slPips, null);
            }
        }

        protected override void OnStop()
        {
            foreach (var p in Positions.Where(x => x.Label == Label && x.SymbolName == SymbolName).ToArray()) p.Close();
        }
		
        protected override double GetFitness(GetFitnessArgs args)
        {
            // H1 timeframe requires higher trade sample for statistical validity
            if (args.TotalTrades < 80)                    return -1000.0;
            if (args.NetProfit <= 0)                      return -1000.0;
            if (args.MaxEquityDrawdownPercentages > 18.0) return -100.0;

            double winRate = (double)args.WinningTrades / args.TotalTrades;
            if (winRate < 0.50) return winRate * 10.0;

            double dd = Math.Max(args.MaxEquityDrawdown, 1.0);
            double recoveryFactor = args.NetProfit / dd;
            double tradeBonus = Math.Min(args.TotalTrades / 180.0, 1.6);
            double winBonus = Math.Min(winRate * winRate * 4.0, 2.5);

            return args.NetProfit * recoveryFactor * winBonus * tradeBonus;
        }		
    }
}