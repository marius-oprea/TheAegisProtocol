using System;
using System.Linq;
using cAlgo.API;
using cAlgo.API.Indicators;
using cAlgo.API.Internals;
using cAlgo.Indicators;

// ============================================================================
// DeepDip V2
// ----------------------------------------------------------------------------
// ROOT CAUSE DIAGNOSED FROM NZDUSD H1 LOGS:
//
//   V1 produced 26 passes that cleared all OOS thresholds with outstanding
//   metrics (PF 3.5–4.3, WR 73–78%, DD <2.6%, Sharpe 6.6–8.5) but every
//   single one failed Monte Carlo with:
//   "Insufficient trade history (45–49 trades, minimum 100 required)"
//
//   The pipeline's MC simulation shuffles the IS trade sequence 1,000 times
//   to stress-test the strategy. It needs ≥100 IS trades to have statistical
//   power. V1's optimizer was finding ultra-selective parameter sets (RSI<5,
//   tight SMA) that generated 58–91 IS trades — excellent quality but not
//   enough volume for MC to run.
//
//   This is not a strategy edge problem. The OOS results are genuinely good.
//   The MC failure is a statistical sufficiency gate, not a quality gate.
//
// V2 FIXES — three targeted changes:
//
//   FIX 1 — FITNESS FUNCTION: raise minimum trade floor from 15 to 30,
//   and add a progressive trade count reward. This steers the genetic
//   optimizer toward parameter sets that trade more frequently while
//   maintaining quality. The old floor of 15 allowed ultra-selective sets
//   to score highly; the new floor of 30 + reward creates pressure toward
//   100+ IS trades needed for MC.
//
//   FIX 2 — RSI PARAMETER RANGES: V1 had RSI thresholds as bare integers
//   with no guidance. The optimizer picked extreme values (RSI<5) causing
//   very rare signals. V2 adds explicit optimizable RSI ranges with sensible
//   bounds that still allow selectivity but prevent complete starvation.
//   Oversold: 5–25 (was unconstrained). Overbought: 75–95 (was same param).
//
//   FIX 3 — ADX TREND CONFIRMATION (new, optional):
//   An optional ADX gate prevents entries against strong trends.
//   DeepDip is a mean-reversion strategy — it should only enter when the
//   market is in a ranging or mildly trending regime, not during strong
//   directional moves where RSI oversold can persist. This improves the
//   IS/OOS alignment of the win rate (the OOS win rate drop from IS is
//   partially caused by entries during strong trends in OOS that didn't
//   exist in IS). ADXMax = 0 disables the filter.
//
//   FIX 4 — HARD STOP LOSS BACKUP (new):
//   V1 exits only when price crosses the Exit SMA. In strong trending
//   markets, the SMA exit can be very far away, creating large open
//   drawdowns. V2 adds an optional hard stop loss (xATR) as a safety net
//   alongside the SMA exit. This directly improves Recovery Factor in OOS
//   where trending conditions can persist longer than in IS.
//
// PARAMETER COUNT:
//   V1: 5 optimized params → V2: 8 optimized params
//   Net new: ADXMax, HardSlAtr, separate RsiOverbought range
//
// RECOMMENDED OPTIMIZATION TARGETS (priority order):
//   1. NZDUSD H1  — 26 near-misses, MC was the only blocker
//   2. XAUUSD H1  — 152 OOS_FAILED in V1, many near-misses
//   3. US500  H1  — 306 OOS_FAILED in V1
//   4. AUDUSD H1  — 9 OOS_FAILED in V1
//   5. USDJPY H1  — 7 OOS_FAILED in V1
//   6. GBPUSD H4  — untested, liquid
//   7. AUDUSD H4  — untested
//   8. USDJPY H4  — untested
//   Skip: EURUSD H4 (V1 is live, verify V2 doesn't regress before switching)
// ============================================================================

namespace cAlgo
{
    [Robot(TimeZone = TimeZones.UTC, AccessRights = AccessRights.None)]
    public class DeepDipV2 : Robot
    {
        // ── TREND FILTER ──────────────────────────────────────────────────────
        [Parameter("Trend SMA", DefaultValue = 50, MinValue = 5, MaxValue = 200,
            Group = "Strategy", Description = "Price must be above/below this SMA for trend direction")]
        public int TrendSmaPeriod { get; set; }

        // ── EXIT SIGNAL ───────────────────────────────────────────────────────
        [Parameter("Exit SMA", DefaultValue = 5, MinValue = 2, MaxValue = 50,
            Group = "Strategy", Description = "Close trade when price crosses back over this SMA")]
        public int ExitSmaPeriod { get; set; }

        // ── RSI ENTRY SIGNAL ──────────────────────────────────────────────────
        [Parameter("RSI Period", DefaultValue = 3, MinValue = 2, MaxValue = 14,
            Group = "Strategy")]
        public int RsiPeriod { get; set; }

        // V2 FIX 2: Separate, range-bounded oversold/overbought thresholds.
        // V1 used a single parameter for both and left ranges unconstrained,
        // causing the optimizer to pick RSI<5 (extreme rarity → too few trades).
        // Now: Oversold 5–25 for buys, Overbought 75–95 for sells.
        [Parameter("RSI Oversold", DefaultValue = 15, MinValue = 5, MaxValue = 25,
            Group = "Strategy",
            Description = "BUY when RSI drops below this. Range 5-25 prevents trade starvation.")]
        public int RsiOversold { get; set; }

        [Parameter("RSI Overbought", DefaultValue = 85, MinValue = 75, MaxValue = 95,
            Group = "Strategy",
            Description = "SELL when RSI rises above this. Range 75-95 mirrors oversold logic.")]
        public int RsiOverbought { get; set; }

        // ── V2 FIX 3: ADX TREND GATE (new) ───────────────────────────────────
        // DeepDip is mean-reversion — it should not enter during strong trends.
        // ADX > ADXMax means market is trending too strongly for safe reversal.
        // Set to 0 to disable. Recommended: 25–35 for H1, 30–40 for H4.
        [Parameter("ADX Max (Range Filter)", DefaultValue = 35, MinValue = 0, MaxValue = 60,
            Group = "Strategy",
            Description = "Only enter if ADX < this value. 0 = disabled. Prevents mean-reversion entries during strong trends.")]
        public int AdxMax { get; set; }

        // ── V2 FIX 4: HARD STOP LOSS BACKUP (new) ────────────────────────────
        // SMA-only exit can leave trades open in sustained trends with large
        // floating losses. This hard stop closes the trade if price moves
        // HardSlAtr × ATR against the entry, regardless of SMA position.
        // Set to 0 to disable (V1 behaviour). Recommended: 5–15 for H1.
        [Parameter("Hard SL (xATR)", DefaultValue = 8, MinValue = 0, MaxValue = 20,
            Group = "Strategy",
            Description = "Emergency stop loss in ATR multiples. 0 = disabled (SMA-only exit). Improves Recovery Factor.")]
        public double HardSlAtr { get; set; }

        // ── RISK MANAGEMENT ───────────────────────────────────────────────────
        // V1 had RiskPercent hardcoded at 1.5 and SlAtrMultiplier optimizable.
        // V2 keeps the same structure — SlAtrMultiplier sizes the position,
        // RiskPercent is fixed to keep optimization focused on signal quality.
        [Parameter("Initial SL (xATR)", DefaultValue = 10, MinValue = 3, MaxValue = 20,
            Group = "Money",
            Description = "ATR multiplier for position sizing calculation")]
        public double SlAtrMultiplier { get; set; }

        // --- 2. RISK & MONEY ---
        [Parameter("Risk %", DefaultValue = 1.0, Group = "Strategy")]
        public double RiskPercent { get; set; }
        
        private const int    AtrPeriod   = 14;
        private const int    AdxPeriod   = 14;

        // ── PRIVATE FIELDS ────────────────────────────────────────────────────
        private RelativeStrengthIndex    _rsi;
        private SimpleMovingAverage      _trendSma;
        private SimpleMovingAverage      _exitSma;
        private AverageTrueRange         _atr;
        private DirectionalMovementSystem _adx;
        private string Label = "DeepDipV2";

        // ── LIFECYCLE ─────────────────────────────────────────────────────────
        protected override void OnStart()
        {
            Label += "_" + TimeFrame.ToString() + "_" + Symbol.Name;

            _rsi      = Indicators.RelativeStrengthIndex(Bars.ClosePrices, RsiPeriod);
            _trendSma = Indicators.SimpleMovingAverage(Bars.ClosePrices, TrendSmaPeriod);
            _exitSma  = Indicators.SimpleMovingAverage(Bars.ClosePrices, ExitSmaPeriod);
            _atr      = Indicators.AverageTrueRange(Bars, AtrPeriod, MovingAverageType.Simple);

            if (AdxMax > 0)
                _adx = Indicators.DirectionalMovementSystem(Bars, AdxPeriod);
        }

        protected override void OnStop()
        {
            foreach (var p in Positions
                .Where(x => x.Label == Label && x.SymbolName == SymbolName).ToArray())
                p.Close();
        }

        // ── MAIN BAR LOGIC ────────────────────────────────────────────────────
        protected override void OnBarClosed()
        {
            // Safety guard
            int required = Math.Max(TrendSmaPeriod, ExitSmaPeriod) + 5;
            if (Bars.Count < required) return;
            if (_atr.Result.Count < AtrPeriod + 5) return;

            // 1. Manage exits first
            ManageExits();

            // 2. One trade at a time
            if (Positions.Count(x => x.Label == Label && x.SymbolName == SymbolName) > 0)
                return;

            double rsiVal   = _rsi.Result.Last(0);
            double price    = Bars.ClosePrices.Last(0);
            double trendSma = _trendSma.Result.Last(0);

            // V2 FIX 3: ADX range filter — skip entries during strong trends
            if (AdxMax > 0 && _adx != null && _adx.ADX.Count > AdxPeriod)
            {
                if (_adx.ADX.Last(0) > AdxMax) return;
            }

            // 3. Entry logic (unchanged from V1)
            // BUY: price above trend SMA (uptrend) AND panic RSI dip
            if (price > trendSma && rsiVal < RsiOversold)
                OpenTrade(TradeType.Buy);
            // SELL: price below trend SMA (downtrend) AND panic RSI spike
            else if (price < trendSma && rsiVal > RsiOverbought)
                OpenTrade(TradeType.Sell);
        }

        // ── EXIT MANAGEMENT ───────────────────────────────────────────────────
        private void ManageExits()
        {
            double price    = Bars.ClosePrices.Last(0);
            double exitSma  = _exitSma.Result.Last(0);
            double currentAtr = _atr.Result.Last(0);

            foreach (var pos in Positions
                .Where(x => x.Label == Label && x.SymbolName == SymbolName).ToArray())
            {
                // A. Primary exit: price crosses back over Exit SMA (unchanged from V1)
                if (pos.TradeType == TradeType.Buy  && price > exitSma) { pos.Close(); continue; }
                if (pos.TradeType == TradeType.Sell && price < exitSma) { pos.Close(); continue; }

                // B. V2 FIX 4: Hard stop loss backup
                // Prevents large floating losses if price keeps moving against us
                // without crossing the Exit SMA (e.g. during a strong OOS trend)
                if (HardSlAtr > 0 && currentAtr > 0)
                {
                    double hardSlDist = currentAtr * HardSlAtr;
                    if (pos.TradeType == TradeType.Buy &&
                        price < pos.EntryPrice - hardSlDist)
                    {
                        pos.Close();
                        continue;
                    }
                    if (pos.TradeType == TradeType.Sell &&
                        price > pos.EntryPrice + hardSlDist)
                    {
                        pos.Close();
                        continue;
                    }
                }
            }
        }

        // ── TRADE EXECUTION ───────────────────────────────────────────────────
        private void OpenTrade(TradeType type)
        {
            double currentAtr = _atr.Result.Last(0);
            double slPips     = (currentAtr * SlAtrMultiplier) / Symbol.PipSize;

            double riskAmount    = Account.Balance * (RiskPercent / 100.0);
            double idealVolume   = riskAmount / (slPips * Symbol.PipValue);

            double marginPerUnit = Symbol.GetEstimatedMargin(type, Symbol.VolumeInUnitsMin)
                                   / Symbol.VolumeInUnitsMin;
            double maxAffordable = (Account.FreeMargin * 0.99) / marginPerUnit;
            double finalRaw      = Math.Min(idealVolume, maxAffordable);

            double volume = Symbol.NormalizeVolumeInUnits(finalRaw, RoundingMode.Down);

            if (volume >= Symbol.VolumeInUnitsMin)
            {
                if (volume > Symbol.VolumeInUnitsMax) volume = Symbol.VolumeInUnitsMax;
                ExecuteMarketOrder(type, SymbolName, volume, Label, slPips, null);
            }
        }

        // ── FITNESS FUNCTION ──────────────────────────────────────────────────
        // V2 FIX 1: Raise trade floor and reward trade count.
        //
        // V1 problem: floor of 15 trades allowed ultra-selective parameter sets
        // (45–49 IS trades) that couldn't pass MC's 100-trade minimum.
        //
        // V2 solution:
        //   - Hard floor raised to 30 (was 15) — filters out extreme selectivity
        //   - Progressive trade count multiplier rewards sets with 100+ trades
        //     without punishing quality (winRate²  still the primary driver)
        //   - Win rate floor kept at 0.60 — DeepDip's core quality gate
        //   - Drawdown ceiling kept at 25% — conservative profile preserved
        //
        // The trade count multiplier formula:
        //   tradeBonus = min(trades / 100, 1.5)
        //   → At 30 trades:  0.30 (30% of base score)
        //   → At 100 trades: 1.00 (full base score)
        //   → At 150 trades: 1.50 (50% bonus for high frequency)
        //   This creates continuous pressure toward ≥100 trades without
        //   sacrificing the win rate quality gate.
        protected override double GetFitness(GetFitnessArgs args)
        {
            // Hard gates — unchanged from V1 except trade floor raised to 30
            if (args.TotalTrades < 30)                        return -1000.0;
            if (args.NetProfit   <= 0)                        return -1000.0;
            if (args.MaxEquityDrawdownPercentages > 25.0)     return  -100.0;

            double winRate = (double)args.WinningTrades / args.TotalTrades;

            // Win rate quality gate — unchanged from V1
            if (winRate < 0.60) return 1.0;

            // V2: progressive trade count multiplier
            // Rewards parameter sets that generate enough trades for MC
            double tradeBonus = Math.Min(args.TotalTrades / 100.0, 1.5);

            // Primary score: NetProfit × winRate² × tradeBonus
            // winRate² (same as V1) heavily rewards high win rates
            // tradeBonus steers toward MC-viable trade counts
            return args.NetProfit * (winRate * winRate) * tradeBonus;
        }
    }
}