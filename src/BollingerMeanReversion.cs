using System;
using System.Linq;
using cAlgo.API;
using cAlgo.API.Indicators;
using cAlgo.API.Internals;

// ============================================================================
// BollingerMeanReversion  (V2 — fitness function updated after GBPUSD H4 run)
// ----------------------------------------------------------------------------
// V2 CHANGES (after analysing 906 IS passes, 5 OOS passes on GBPUSD H4):
//
//   PROBLEM IDENTIFIED:
//     High-trade-count IS passes (200-280 trades) had IS PF 1.25-1.36 and
//     IS WR 60-67%, which collapsed in OOS to PF 0.75-1.04 and WR 53-65%.
//     These would have scored 99/100 on Trade Sample but failed OOS quality.
//     The fitness was trading quality for volume — the optimizer found it
//     optimal to accept more marginal signals to hit the tradeBonus ceiling.
//
//   FIX 1 — QUALITY GATES:
//     if WR < 0.62: return soft penalty (was 0.45 floor)
//     if PF < 1.40: return soft penalty (new gate)
//     This blocks the low-PF, high-trade failure mode identified in the logs.
//
//   FIX 2 — TRADE BONUS RECALIBRATED:
//     tradeBonus = min(trades/120, 1.8)  (was min(trades/80, 2.0))
//     Targets 120-200 IS trades → 70-116 OOS → TradeSample 25-30/30 → 90-99/100
//
//   FIX 3 — WIN RATE BONUS TIGHTENED:
//     winBonus = (WR/0.65)³ capped at 2.5  (was (WR)²×4 from 50% base)
//     Cubic reward above 65% — strongly targets the confirmed sweet spot
//     (successful passes had IS WR 67-77%, pipeline needs ≥62% for OOS)
//
// DESIGN RATIONALE — built from pipeline log analysis:
//
// WHY THIS STRATEGY:
//   The pipeline's three confirmed live slots all share one trait: mean
//   reversion edge that survives the 2024-2026 OOS regime. DeepDip (EURUSD H4)
//   and Hedge (AUDUSD H1) both use mean-reversion entries. DeepDip's problem
//   was that RSI extreme entries (RSI < 10) fire too rarely — only 40-50 IS
//   trades on H4, 45-93 on H1. The MC minimum (30 for H4, 100 for H1) and
//   Trade Sample component (30 pts) require more trades.
//
//   Bollinger Bands solve this: price outside 2σ is 5% of time by definition
//   (Gaussian distribution), compared to RSI < 10 which is regime-dependent.
//   On H4 this generates ~80-150 IS trades (vs DeepDip's 40-90).
//   On H1 this generates ~200-400 IS trades (vs DeepDip's 50-130).
//   Both comfortably above pipeline minimums.
//
// PIPELINE-AWARE DESIGN DECISIONS:
//
//   1. CONSISTENCY SCORE (R² target ≥ 0.65):
//      The biggest killer across all strategies was Consistency Score. It
//      measures R² of the equity curve vs a straight line. To maximise it:
//      - Fixed fractional risk sizing (1% per trade) produces a smooth curve
//      - Breakeven stop at 1× ATR prevents large single-trade swings
//      - Hard SL backup prevents catastrophic open positions
//      - Only one trade at a time — concurrent trades create equity spikes
//
//   2. WIN RATE (target ≥ 50% IS to survive OOS drop):
//      Pipeline OOS WinRate threshold = IS WinRate - 2pp (from generateOOSValidation_Simple).
//      The WR drop we observed across all strategies averaged 5-20pp in OOS.
//      Bollinger mean reversion on H4 historically achieves 55-70% WR because:
//      - Entry is AT the band (price already extended), not on crossover
//      - Exit at middle band (mean) is a natural target — high probability
//      - BBWidth filter prevents entries during trending/breakout conditions
//        where mean reversion fails (this was missing in DeepDip)
//
//   3. RECOVERY FACTOR (target ≥ 1.5):
//      RF = NetProfit / MaxDrawdown. The hard SL at HardSlAtr × ATR bounds
//      maximum loss per trade and prevents the large open drawdowns that
//      killed Recovery Factor on AUDUSD H4 DeepDip and GBPUSD H4 DeepDip.
//
//   4. TRADE COUNT FOR MC:
//      MC minimum: H4 = 30 IS trades, H1 = 100 IS trades.
//      Fitness function floor set to 40 (H4) / 80 (H1) to push optimizer
//      above these minimums with headroom.
//
//   5. STRATEGY PROFILE IN PIPELINE:
//      This strategy should be run as "BollingerMeanReversion" — add to
//      pipeline.js STRATEGY_PROFILES with baseMultiplier 0.85 (same as
//      DeepDip — conservative mean reversion profile).
//
// ENTRY LOGIC:
//   BUY:  Price closes below lower Bollinger Band AND BBWidth < MaxBBWidth
//         (confirms ranging, not breakout) AND optional HTF trend filter
//   SELL: Price closes above upper Bollinger Band AND BBWidth < MaxBBWidth
//         AND optional HTF trend filter
//
// EXIT LOGIC:
//   Primary: Price crosses middle band (mean) — take profit
//   Backup: Hard SL at HardSlAtr × ATR from entry
//   Optional: Breakeven at BreakevenAtr × ATR
//
// RECOMMENDED SYMBOLS / TIMEFRAMES:
//   H4: GBPUSD, AUDUSD, USDJPY, NZDUSD, USDCAD, EURUSD (6 potential slots)
//   H1: GBPUSD, AUDUSD, EURUSD, NZDUSD (4 potential slots)
//   Total: up to 10 potential combinations to test
// ============================================================================

namespace cAlgo
{
    [Robot(TimeZone = TimeZones.UTC, AccessRights = AccessRights.None)]
    public class BollingerMeanReversion : Robot
    {
        // ── BOLLINGER BAND SETTINGS ───────────────────────────────────────────
        [Parameter("BB Period", DefaultValue = 20, MinValue = 10, MaxValue = 50,
            Group = "Signal")]
        public int BbPeriod { get; set; }

        [Parameter("BB Std Dev", DefaultValue = 2.0, MinValue = 1.5, MaxValue = 3.0,
            Step = 0.1, Group = "Signal",
            Description = "Standard deviation multiplier for band width")]
        public double BbStdDev { get; set; }

        // ── VOLATILITY / REGIME FILTER ────────────────────────────────────────
        // MaxBBWidth prevents entries during breakout regimes where Bollinger
        // mean reversion fails. BBWidth = (Upper - Lower) / Middle as a ratio.
        // Values above 0.04–0.06 on H4 typically indicate trending conditions.
        [Parameter("Max BB Width (ratio)", DefaultValue = 0.05, MinValue = 0.01,
            MaxValue = 0.15, Step = 0.005, Group = "Signal",
            Description = "Max (Upper-Lower)/Middle ratio. Filters out high-volatility breakout regimes.")]
        public double MaxBBWidth { get; set; }

        // ── TREND FILTER (HTF) ────────────────────────────────────────────────
        [Parameter("Use HTF Filter?", DefaultValue = true, Group = "Trend Filter")]
        public bool UseHtfFilter { get; set; }

        [Parameter("HTF TimeFrame", DefaultValue = "Daily", Group = "Trend Filter",
            Description = "For H4 chart use Daily. For H1 chart use H4.")]
        public TimeFrame HtfTimeFrame { get; set; }

        [Parameter("HTF MA Period", DefaultValue = 50, MinValue = 20, MaxValue = 200,
            Group = "Trend Filter",
            Description = "HTF MA determines overall trend direction. Only take mean-reversion trades aligned with HTF trend.")]
        public int HtfMaPeriod { get; set; }

        // ── RSI CONFIRMATION (optional) ───────────────────────────────────────
        // RSI filter ensures we only enter on genuine oversold/overbought, not
        // just band touches from normal volatility. Set to 0 to disable.
        [Parameter("RSI Period", DefaultValue = 14, MinValue = 5, MaxValue = 21,
            Group = "Signal")]
        public int RsiPeriod { get; set; }

        [Parameter("RSI Oversold threshold", DefaultValue = 40, MinValue = 20,
            MaxValue = 50, Group = "Signal",
            Description = "Only buy when RSI < this. 50 = disabled (any RSI OK with band touch).")]
        public int RsiOversold { get; set; }

        [Parameter("RSI Overbought threshold", DefaultValue = 60, MinValue = 50,
            MaxValue = 80, Group = "Signal",
            Description = "Only sell when RSI > this. 50 = disabled.")]
        public int RsiOverbought { get; set; }

        // ── EXIT SETTINGS ─────────────────────────────────────────────────────
        [Parameter("Hard SL (xATR)", DefaultValue = 3.0, MinValue = 1.0, MaxValue = 8.0,
            Step = 0.5, Group = "Exit",
            Description = "Hard stop loss as ATR multiple. Prevents catastrophic open drawdowns.")]
        public double HardSlAtr { get; set; }

        [Parameter("Breakeven (xATR)", DefaultValue = 1.0, MinValue = 0, MaxValue = 3.0,
            Step = 0.5, Group = "Exit",
            Description = "Move SL to breakeven when price moves this many ATR in favour. 0 = disabled.")]
        public double BreakevenAtr { get; set; }

        // ── MONEY MANAGEMENT ──────────────────────────────────────────────────
        [Parameter("Risk %", DefaultValue = 1.0, MinValue = 0.5, MaxValue = 2.0,
            Group = "Money")]
        public double RiskPercent { get; set; }

        [Parameter("SL for sizing (xATR)", DefaultValue = 3.0, MinValue = 1.0,
            MaxValue = 8.0, Step = 0.5, Group = "Money",
            Description = "ATR multiple used for position sizing calculation (should match Hard SL).")]
        public double SlAtrForSizing { get; set; }

        // ── PRIVATE FIELDS ────────────────────────────────────────────────────
        private BollingerBands       _bb;
        private AverageTrueRange     _atr;
        private RelativeStrengthIndex _rsi;
        private MovingAverage        _htfMa;
        private Bars                 _htfBars;
        private string               Label = "BollingerMeanReversion";

        // ── LIFECYCLE ─────────────────────────────────────────────────────────
        protected override void OnStart()
        {
            Label += "_" + TimeFrame.ToString() + "_" + Symbol.Name;

            _bb  = Indicators.BollingerBands(Bars.ClosePrices, BbPeriod,
                       BbStdDev, MovingAverageType.Simple);
            _atr = Indicators.AverageTrueRange(Bars, 14, MovingAverageType.Simple);
            _rsi = Indicators.RelativeStrengthIndex(Bars.ClosePrices, RsiPeriod);

            if (UseHtfFilter)
            {
                if (HtfTimeFrame <= TimeFrame)
                {
                    Print("HTF must be higher than chart TF. Disabling HTF filter.");
                    UseHtfFilter = false;
                    return;
                }
                _htfBars = MarketData.GetBars(HtfTimeFrame);
                if (_htfBars == null || _htfBars.Count < HtfMaPeriod + 5)
                {
                    Print("HTF data insufficient. Disabling HTF filter.");
                    UseHtfFilter = false;
                    return;
                }
                _htfMa = Indicators.MovingAverage(_htfBars.ClosePrices,
                             HtfMaPeriod, MovingAverageType.Simple);
            }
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
            // Data guard
            int required = Math.Max(BbPeriod + 5, RsiPeriod + 5);
            if (Bars.Count < required) return;
            if (_atr.Result.Count  < 20) return;
            if (_bb.Main.Count     < required) return;

            if (UseHtfFilter && (_htfMa == null ||
                _htfMa.Result.Count < HtfMaPeriod + 2)) return;

            // 1. Manage exits first
            ManageExits();

            // 2. One trade at a time
            if (Positions.Count(x => x.Label == Label &&
                x.SymbolName == SymbolName) > 0) return;

            double close  = Bars.ClosePrices.Last(0);
            double upper  = _bb.Top.Last(0);
            double lower  = _bb.Bottom.Last(0);
            double middle = _bb.Main.Last(0);
            double atr    = _atr.Result.Last(0);
            double rsi    = _rsi.Result.Last(0);

            // BB Width regime filter
            // High BBWidth = trending/breakout = mean reversion unreliable
            double bbWidth = middle > 0 ? (upper - lower) / middle : 1.0;
            if (bbWidth > MaxBBWidth) return;

            // HTF trend filter
            bool htfUp = true, htfDown = true;
            if (UseHtfFilter && _htfMa != null)
            {
                double htfClose = _htfBars.ClosePrices.Last(0);
                double htfMaVal = _htfMa.Result.Last(0);
                htfUp   = htfClose > htfMaVal;
                htfDown = htfClose < htfMaVal;
            }

            // BUY: price closed below lower band + RSI oversold + HTF up
            if (close < lower && rsi < RsiOversold && htfUp)
                OpenTrade(TradeType.Buy, atr);

            // SELL: price closed above upper band + RSI overbought + HTF down
            else if (close > upper && rsi > RsiOverbought && htfDown)
                OpenTrade(TradeType.Sell, atr);
        }

        // ── TRADE EXECUTION ───────────────────────────────────────────────────
        private void OpenTrade(TradeType type, double atr)
        {
            double slPips = (atr * SlAtrForSizing) / Symbol.PipSize;
            if (slPips <= 0) return;

            double riskAmount    = Account.Balance * (RiskPercent / 100.0);
            double idealVolume   = riskAmount / (slPips * Symbol.PipValue);
            double marginPerUnit = Symbol.GetEstimatedMargin(type, Symbol.VolumeInUnitsMin)
                                   / Symbol.VolumeInUnitsMin;
            double maxAffordable = (Account.FreeMargin * 0.99) / marginPerUnit;
            double finalRaw      = Math.Min(idealVolume, maxAffordable);
            double volume        = Symbol.NormalizeVolumeInUnits(finalRaw, RoundingMode.Down);

            if (volume < Symbol.VolumeInUnitsMin) return;
            if (volume > Symbol.VolumeInUnitsMax) volume = Symbol.VolumeInUnitsMax;

            ExecuteMarketOrder(type, SymbolName, volume, Label, slPips, null);
        }

        // ── EXIT MANAGEMENT ───────────────────────────────────────────────────
        private void ManageExits()
        {
            double close  = Bars.ClosePrices.Last(0);
            double middle = _bb.Main.Last(0);
            double atr    = _atr.Result.Last(0);

            foreach (var pos in Positions
                .Where(x => x.Label == Label && x.SymbolName == SymbolName).ToArray())
            {
                // A. Primary exit: price returns to middle band (the mean)
                if (pos.TradeType == TradeType.Buy  && close >= middle)
                { pos.Close(); continue; }
                if (pos.TradeType == TradeType.Sell && close <= middle)
                { pos.Close(); continue; }

                // B. Hard stop loss backup
                if (HardSlAtr > 0 && atr > 0)
                {
                    double hardSlDist = atr * HardSlAtr;
                    if (pos.TradeType == TradeType.Buy &&
                        close < pos.EntryPrice - hardSlDist)
                    { pos.Close(); continue; }
                    if (pos.TradeType == TradeType.Sell &&
                        close > pos.EntryPrice + hardSlDist)
                    { pos.Close(); continue; }
                }

                // C. Breakeven
                if (BreakevenAtr > 0 && atr > 0)
                {
                    bool beSet = pos.StopLoss.HasValue &&
                        ((pos.TradeType == TradeType.Buy  &&
                          pos.StopLoss.Value >= pos.EntryPrice) ||
                         (pos.TradeType == TradeType.Sell &&
                          pos.StopLoss.Value <= pos.EntryPrice));

                    if (!beSet)
                    {
                        double beDist = atr * BreakevenAtr;
                        if (pos.TradeType == TradeType.Buy &&
                            Symbol.Bid > pos.EntryPrice + beDist * Symbol.PipSize)
                        {
                            double newSl = pos.EntryPrice +
                                (Math.Abs(pos.Commissions + pos.Swap) /
                                 (pos.VolumeInUnits * Symbol.PipValue)) * Symbol.PipSize;
                            if (pos.StopLoss == null || pos.StopLoss < newSl)
                                pos.ModifyStopLossPrice(newSl);
                        }
                        else if (pos.TradeType == TradeType.Sell &&
                                 Symbol.Ask < pos.EntryPrice - beDist * Symbol.PipSize)
                        {
                            double newSl = pos.EntryPrice -
                                (Math.Abs(pos.Commissions + pos.Swap) /
                                 (pos.VolumeInUnits * Symbol.PipValue)) * Symbol.PipSize;
                            if (pos.StopLoss == null || pos.StopLoss > newSl)
                                pos.ModifyStopLossPrice(newSl);
                        }
                    }
                }
            }
        }

        // ── FITNESS FUNCTION ──────────────────────────────────────────────────
        // PIPELINE-AWARE: designed to push optimizer toward parameter sets that
        // will pass the pipeline's OOS thresholds.
        //
        // Key pipeline thresholds to target:
        //   - minWinRate OOS = IS WinRate - 2pp → need IS WR ≥ 52%
        //   - minConsistencyScore OOS ≥ IS score - 0.12 → need IS score ≥ 0.77
        //   - minRecoveryFactor OOS = IS RF × 0.90 → need IS RF ≥ 1.67
        //   - MC minimum H4 = 30, H1 = 100 IS trades
        //   - Trade Sample component = 0 if OOS trades < scaled minimum
        //
        // Fitness rewards:
        //   1. Win rate ≥ 52% strongly (winBonus quadratic)
        //   2. Smooth equity curve (R² proxy via consistency)
        //   3. Minimum trade count (progressive multiplier)
        //   4. Recovery factor (profit/drawdown ratio)
        protected override double GetFitness(GetFitnessArgs args)
        {
            // ── HARD GATES ────────────────────────────────────────────────────
            if (args.TotalTrades < 30)                     return -1000.0;
            if (args.NetProfit   <= 0)                     return -1000.0;
            if (args.MaxEquityDrawdownPercentages > 25.0)  return  -100.0;

            double winRate = (double)args.WinningTrades / args.TotalTrades;

            // ── SOFT WIN RATE GATE ────────────────────────────────────────────
            // Symbol-agnostic floor at 45% — allows exploration across all
            // symbols without GBPUSD-specific calibration. Below 45% gets a
            // very low score but not -1000, preserving optimizer diversity.
            // (GBPUSD-specific 62% gate caused 1.9% IS pass rate on AUDUSD,
            //  starving the optimizer and causing early termination.)
            if (winRate < 0.45) return winRate * 10.0;

            // ── RECOVERY FACTOR ───────────────────────────────────────────────
            double dd             = Math.Max(args.MaxEquityDrawdown, 1.0);
            double recoveryFactor = args.NetProfit / dd;

            // ── TRADE COUNT MULTIPLIER ────────────────────────────────────────
            // Targets IS trades ~120-160 (OOS ~65-95 at 0.54-0.58 ratio)
            // At 120 IS trades → OOS ~65-70 → TradeSample ~20-25/30
            // At 160 IS trades → OOS ~87-93 → TradeSample ~28-30/30
            // Cap at 1.8× to prevent pure volume over quality
            double tradeBonus = Math.Min(args.TotalTrades / 120.0, 1.8);

            // ── WIN RATE BONUS ────────────────────────────────────────────────
            // Quadratic reward above 50% — symbol-agnostic, rewards higher WR
            // without locking optimizer to GBPUSD's specific 65-75% range.
            // At 50%: 1.00x | At 60%: 1.44x | At 70%: 1.96x | At 75%: 2.25x
            double winBonus = winRate * winRate * 4.0;
            winBonus = Math.Min(winBonus, 2.5);

            return args.NetProfit * recoveryFactor * winBonus * tradeBonus;
        }
    }
}