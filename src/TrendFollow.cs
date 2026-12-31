using System;
using System.Linq;
using cAlgo.API;
using cAlgo.API.Indicators;
using cAlgo.API.Internals;
using cAlgo.Indicators;

namespace cAlgo
{
    [Robot(TimeZone = TimeZones.UTC, AccessRights = AccessRights.None)]
    public class TrendFollow : Robot
    {
        [Parameter("Use HTF?", DefaultValue = true, Group = "Time Frame")]
        public bool UseHtfFilter { get; set; }
        
        [Parameter("HTF Filter", DefaultValue = "Hour4", Group = "Time Frame")]
        public TimeFrame HtfTimeFrame { get; set; }

        // --- 1. MA SETTINGS ---
        [Parameter("MA Type", DefaultValue = MovingAverageType.Exponential, Group = "MA Logic")]
        public MovingAverageType MaType { get; set; }

        [Parameter("Fast MA", DefaultValue = 21, Group = "MA Logic")]
        public int FastPeriod { get; set; }        

        [Parameter("Slow MA", DefaultValue = 50, Group = "MA Logic")]
        public int SlowPeriod { get; set; }

        [Parameter("Use Slope Filter?", DefaultValue = true, Group = "MA Logic")]
        public bool UseSlopeFilter { get; set; }

        // --- 2. ENTRY FILTERS ---
        [Parameter("Max Deviation (xATR)", DefaultValue = 2.0, Group = "Entry")]
        public double MaxDeviationAtr { get; set; }

        // --- 3. EXIT LOGIC ---
        [Parameter("Trail Buffer (xATR)", DefaultValue = 2.0, Group = "Exit")]
        public double TrailBufferAtr { get; set; }

        // SMART BREAKEVEN (Trigger Only)
        [Parameter("BE Trigger (xATR)", DefaultValue = 1.5, MinValue = 0, Step = 0.5, Group = "Exit", Description = "0 to disable")]
        public double BreakevenTriggerAtr { get; set; }

        // --- 4. MONEY MANAGEMENT ---
        [Parameter("Initial SL", DefaultValue = 1.5, Group = "Money")]
        public double InitialSlAtr { get; set; }
        
        [Parameter("Risk %", DefaultValue = 1.0, Group = "Money")]
        public double RiskPercent { get; set; }

        // --- VARIABLES ---
        private MovingAverage _chartFast;
        private MovingAverage _chartSlow;
        private AverageTrueRange _atr;
        private MovingAverage _htfFast;
        private MovingAverage _htfSlow;
        private Bars _htfBars;
        private string Label = "TrendFollow";
        
        // Anti-Whipsaw Variable
        private int _lastIndexTraded = -1;

        protected override void OnStart()
        {
            Label += "_" + TimeFrame.ToString() + "_" + Symbol.Name;

            _chartFast = Indicators.MovingAverage(Bars.ClosePrices, FastPeriod, MaType);
            _chartSlow = Indicators.MovingAverage(Bars.ClosePrices, SlowPeriod, MaType);
            _atr = Indicators.AverageTrueRange(Bars, 14, MovingAverageType.Simple);

            if (UseHtfFilter)
            {
                if (HtfTimeFrame <= TimeFrame) 
                { 
                    Print("HTF must be higher than Chart TimeFrame. Disabling HTF filter.");
                    UseHtfFilter = false; 
                    return; 
                }
                
                _htfBars = MarketData.GetBars(HtfTimeFrame);
                
                if (_htfBars == null || _htfBars.Count < SlowPeriod + 10) 
                {
                    Print("Warning: HTF data failed to load or is insufficient. Disabling UseHtfFilter.");
                    UseHtfFilter = false;
                }
                else
                {
                    _htfFast = Indicators.MovingAverage(_htfBars.ClosePrices, FastPeriod, MaType);
                    _htfSlow = Indicators.MovingAverage(_htfBars.ClosePrices, SlowPeriod, MaType);
                }
            }
        }

        protected override void OnStop()
        {
            foreach (var p in Positions.Where(x => x.Label == Label && x.SymbolName == SymbolName).ToArray()) p.Close();
        }

        protected override void OnBarClosed()
        {
            int requiredBars = SlowPeriod + 5; 

            if (Bars.Count < requiredBars) return;
            
            if (_chartFast.Result.Count < requiredBars || 
                _chartSlow.Result.Count < requiredBars || 
                _atr.Result.Count < requiredBars) 
                return;

            if (UseHtfFilter)
            {
                if (_htfFast == null || _htfSlow == null || 
                    _htfFast.Result.Count < requiredBars || _htfSlow.Result.Count < requiredBars) 
                    return;
            }
            
            // 1. Process current positions safely
            ManageExitsAndTrail();

            // 2. Block if a position is already live
            if (Positions.Count(x => x.Label == Label && x.SymbolName == SymbolName) > 0) return;

            // 3. CRITICAL ANTI-WHIPSAW FIX: Block if we already traded this closed bar cycle
            if (_lastIndexTraded == Bars.Count) return;

            // Trend Logic (Last(0) represents the stable closed bar in this scope)
            double fast = _chartFast.Result.Last(0);
            double slow = _chartSlow.Result.Last(0);
            bool isChartUp = fast > slow;
            bool isChartDown = fast < slow;

            if (UseSlopeFilter)
            {
                double slowPrev = _chartSlow.Result.Last(3); 
                if (isChartUp && slow <= slowPrev) isChartUp = false; 
                if (isChartDown && slow >= slowPrev) isChartDown = false; 
            }
            
            bool isHtfUp = true; 
            bool isHtfDown = true;
            if (UseHtfFilter)
            {
                isHtfUp = _htfFast.Result.Last(0) > _htfSlow.Result.Last(0);
                isHtfDown = _htfFast.Result.Last(0) < _htfSlow.Result.Last(0);
            }

            double currentPrice = Bars.ClosePrices.Last(0);
            double deviation = Math.Abs(currentPrice - slow) / _atr.Result.Last(0);
            bool isSafeZone = deviation <= MaxDeviationAtr;

            if (isChartUp && isHtfUp && isSafeZone) 
            {
                _lastIndexTraded = Bars.Count; // Lock the bar index
                OpenTrade(TradeType.Buy);
            }
            else if (isChartDown && isHtfDown && isSafeZone) 
            {
                _lastIndexTraded = Bars.Count; // Lock the bar index
                OpenTrade(TradeType.Sell);
            }
        }
        
        private void OpenTrade(TradeType type)
        {
            double currentAtr = _atr.Result.Last(0);
            double slPips = (currentAtr * InitialSlAtr) / Symbol.PipSize;
            
            double riskAmount = Account.Balance * (RiskPercent / 100);
            double volRaw = riskAmount / (slPips * Symbol.PipValue);
            
            double marginPerUnit = Symbol.GetEstimatedMargin(type, Symbol.VolumeInUnitsMin) / Symbol.VolumeInUnitsMin;
            double maxAffordable = (Account.FreeMargin * 0.99) / marginPerUnit;
            double finalRaw = Math.Min(volRaw, maxAffordable);

            double volume = Symbol.NormalizeVolumeInUnits(finalRaw, RoundingMode.Down);

            if (volume >= Symbol.VolumeInUnitsMin)
            {
                if (volume > Symbol.VolumeInUnitsMax) volume = Symbol.VolumeInUnitsMax;
                ExecuteMarketOrder(type, SymbolName, volume, Label, slPips, null);
            }
        }

        private void ManageExitsAndTrail()
        {
            double slowEma = _chartSlow.Result.Last(0);
            double fastEma = _chartFast.Result.Last(0);
            double currentAtr = _atr.Result.Last(0);
            
            double trailBuffer = currentAtr * TrailBufferAtr;
            double beTriggerDist = currentAtr * BreakevenTriggerAtr;

            foreach (var pos in Positions.Where(x => x.Label == Label && x.SymbolName == SymbolName))
            {
                // A. Trend Reversal Exit
                if (pos.TradeType == TradeType.Buy && fastEma < slowEma) { pos.Close(); continue; }
                if (pos.TradeType == TradeType.Sell && fastEma > slowEma) { pos.Close(); continue; }

                // B. EXACT MATH BREAKEVEN
                if (BreakevenTriggerAtr > 0)
                {
                    bool isBreakevenEstablished = false;
                    
                    if (pos.StopLoss.HasValue)
                    {
                        isBreakevenEstablished = (pos.TradeType == TradeType.Buy && pos.StopLoss.Value >= pos.EntryPrice) ||
                                                 (pos.TradeType == TradeType.Sell && pos.StopLoss.Value <= pos.EntryPrice);
                    }

                    if (!isBreakevenEstablished) 
                    {
                        double totalCostMoney = pos.Commissions + pos.Swap;
                        double costToCover = Math.Abs(totalCostMoney);
                        double pipsToCover = costToCover / (pos.VolumeInUnits * Symbol.PipValue);
                        double priceDistToCover = pipsToCover * Symbol.PipSize;
                    
                        if (pos.TradeType == TradeType.Buy)
                        {
                            if (Symbol.Bid > pos.EntryPrice + (beTriggerDist * Symbol.PipSize))
                            {
                                double newSl = pos.EntryPrice + priceDistToCover;
                                if (pos.StopLoss == null || pos.StopLoss < newSl) pos.ModifyStopLossPrice(newSl);
                            }
                        }
                        else // Sell
                        {
                            if (Symbol.Ask < pos.EntryPrice - (beTriggerDist * Symbol.PipSize))
                            {
                                double newSl = pos.EntryPrice - priceDistToCover;
                                if (pos.StopLoss == null || pos.StopLoss > newSl) pos.ModifyStopLossPrice(newSl);
                            }
                        }
                    }
                }
                
                // C. Trailing Stop (Using Last(0) which is perfectly stable inside OnBarClosed)
                if (pos.TradeType == TradeType.Buy)
                {
                    double newSl = Bars.LowPrices.Last(0) - trailBuffer;
                    if (pos.StopLoss == null || newSl > pos.StopLoss)
                    {
                        // Removed the volatile spread check to ensure stop modifications deploy smoothly
                        if (newSl < Symbol.Bid) pos.ModifyStopLossPrice(newSl);
                    }
                }
                else // Sell
                {
                    double newSl = Bars.HighPrices.Last(0) + trailBuffer;
                    if (pos.StopLoss == null || newSl < pos.StopLoss)
                    {
                        // Removed the volatile spread check to ensure stop modifications deploy smoothly
                        if (newSl > Symbol.Ask) pos.ModifyStopLossPrice(newSl);
                    }
                }
            }
        }
        
        protected override double GetFitness(GetFitnessArgs args)
        {
            if (args.TotalTrades < 20) return -1000.0;
            if (args.NetProfit <= 0) return -1000.0;
            if (args.MaxEquityDrawdownPercentages > 35.0) return -100.0;
            
            double dd = args.MaxEquityDrawdown;
            if (dd < 1.0) dd = 1.0;
            
            return args.NetProfit / dd;
        }
    }
}