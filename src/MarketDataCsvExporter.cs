
using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Text;
using cAlgo.API;

namespace cAlgo.Robots
{
    [Robot(TimeZone = TimeZones.UTC, AccessRights = AccessRights.None)]
    public class MarketDataCsvExporter : Robot
    {
        private const string ExporterVersion = "2.0.0";

        [Parameter("Start date (UTC)", DefaultValue = "2015-01-01")]
        public string StartDateUtc { get; set; }

        [Parameter("End date (UTC, inclusive)", DefaultValue = "2025-12-31")]
        public string EndDateUtc { get; set; }

        [Parameter("Maximum history-load attempts", DefaultValue = 200, MinValue = 1, MaxValue = 2000)]
        public int MaximumHistoryLoads { get; set; }

        [Parameter("File name prefix", DefaultValue = "ICM")]
        public string FileNamePrefix { get; set; }

        protected override void OnStart()
        {
            Print("========================================");
            Print("MarketDataCsvExporter v{0}", ExporterVersion);
            Print("========================================");

            DateTime startDate;
            DateTime endDate;

            if (!DateTime.TryParseExact(StartDateUtc, "yyyy-MM-dd",
                CultureInfo.InvariantCulture, DateTimeStyles.None, out startDate))
            {
                Print("ERROR: Invalid start date.");
                Stop();
                return;
            }

            if (!DateTime.TryParseExact(EndDateUtc, "yyyy-MM-dd",
                CultureInfo.InvariantCulture, DateTimeStyles.None, out endDate))
            {
                Print("ERROR: Invalid end date.");
                Stop();
                return;
            }

            startDate = DateTime.SpecifyKind(startDate, DateTimeKind.Utc);
            endDate = DateTime.SpecifyKind(endDate.AddDays(1), DateTimeKind.Utc);

            if (startDate >= endDate)
            {
                Print("ERROR: Invalid date range.");
                Stop();
                return;
            }

            Print("Symbol: {0}", SymbolName);
            Print("Timeframe: {0}", TimeFrame);
            Print("Requested UTC range: {0:yyyy-MM-dd} to {1:yyyy-MM-dd}",
                startDate, endDate.AddDays(-1));

            // Protect against empty history before accessing Bars[0].
            if (Bars.Count == 0)
            {
                Print("ERROR: No historical bars available.");
                Stop();
                return;
            }

            Print("Initial bars: {0}", Bars.Count);
            Print("Initial oldest bar: {0:yyyy-MM-dd HH:mm:ss}",
                Bars[0].OpenTime);

            // Load older history until the requested start date is reached.
            int loadAttempts = 0;
            int totalLoaded = 0;

            while (Bars.Count > 0 &&
                   Bars[0].OpenTime > startDate &&
                   loadAttempts < MaximumHistoryLoads)
            {
                int loaded = Bars.LoadMoreHistory();

                loadAttempts++;
                totalLoaded += loaded;

                Print(
                    "History load {0}: added {1}, total {2}, oldest {3:yyyy-MM-dd HH:mm:ss} UTC",
                    loadAttempts,
                    loaded,
                    Bars.Count,
                    Bars[0].OpenTime);

                if (loaded <= 0)
                    break;
            }

            if (Bars.Count == 0)
            {
                Print("ERROR: History became empty.");
                Stop();
                return;
            }

            DateTime oldestAvailable =
                DateTime.SpecifyKind(Bars[0].OpenTime, DateTimeKind.Utc);

            DateTime newestAvailable =
                DateTime.SpecifyKind(Bars[Bars.Count - 1].OpenTime, DateTimeKind.Utc);

            bool insufficientHistory = oldestAvailable > startDate;

            Print("History loading finished.");
            Print("Load attempts: {0}", loadAttempts);
            Print("Additional bars loaded: {0}", totalLoaded);
            Print("Oldest available: {0:yyyy-MM-dd HH:mm:ss} UTC", oldestAvailable);
            Print("Newest available: {0:yyyy-MM-dd HH:mm:ss} UTC", newestAvailable);

            if (insufficientHistory)
            {
                Print("WARNING: Requested start date was not reached.");
            }

            // Exclude the current, potentially forming candle.
            int lastClosedIndex = Bars.Count - 2;

            if (lastClosedIndex < 0)
            {
                Print("ERROR: No closed candles available.");
                Stop();
                return;
            }

            var csv = new StringBuilder();

            csv.AppendLine(
                "timestamp_utc,symbol,timeframe,open,high,low,close,tick_volume");

            var timestamps = new HashSet<DateTime>();

            int exportedRows = 0;
            int duplicateCount = 0;
            int nonChronologicalCount = 0;
            int invalidOhlcCount = 0;
            int gapCount = 0;

            DateTime? firstExported = null;
            DateTime? lastExported = null;
            DateTime? previousExported = null;

            TimeSpan expectedInterval = GetExpectedInterval(
                TimeFrame.ToString());

            for (int i = 0; i <= lastClosedIndex; i++)
            {
                var bar = Bars[i];

                DateTime time = DateTime.SpecifyKind(
                    bar.OpenTime, DateTimeKind.Utc);

                if (time < startDate || time >= endDate)
                    continue;

                if (!timestamps.Add(time))
                    duplicateCount++;

                if (previousExported.HasValue)
                {
                    if (time <= previousExported.Value)
                        nonChronologicalCount++;

                    if (expectedInterval > TimeSpan.Zero &&
                        time - previousExported.Value >
                        TimeSpan.FromTicks(expectedInterval.Ticks * 3 / 2))
                    {
                        gapCount++;
                    }
                }

                if (bar.High < bar.Low ||
                    bar.High < Math.Max(bar.Open, bar.Close) ||
                    bar.Low > Math.Min(bar.Open, bar.Close) ||
                    bar.Open <= 0 ||
                    bar.High <= 0 ||
                    bar.Low <= 0 ||
                    bar.Close <= 0)
                {
                    invalidOhlcCount++;
                }

                if (!firstExported.HasValue)
                    firstExported = time;

                lastExported = time;
                previousExported = time;

                csv.Append(time.ToString(
                    "yyyy-MM-dd'T'HH:mm:ss.fff'Z'",
                    CultureInfo.InvariantCulture)).Append(',');

                csv.Append(SymbolName).Append(',');
                csv.Append(TimeFrame).Append(',');

                csv.Append(bar.Open.ToString("R",
                    CultureInfo.InvariantCulture)).Append(',');

                csv.Append(bar.High.ToString("R",
                    CultureInfo.InvariantCulture)).Append(',');

                csv.Append(bar.Low.ToString("R",
                    CultureInfo.InvariantCulture)).Append(',');

                csv.Append(bar.Close.ToString("R",
                    CultureInfo.InvariantCulture)).Append(',');

                csv.Append(bar.TickVolume.ToString(
                    CultureInfo.InvariantCulture));

                csv.AppendLine();

                exportedRows++;
            }

            Print("----------------------------------------");
            Print("EXPORT DIAGNOSTICS");
            Print("----------------------------------------");

            Print("Exported rows: {0}", exportedRows);
            Print("Duplicate timestamps: {0}", duplicateCount);
            Print("Non-chronological timestamps: {0}", nonChronologicalCount);
            Print("Invalid OHLC candles: {0}", invalidOhlcCount);

            if (expectedInterval > TimeSpan.Zero)
                Print("Intervals exceeding 1.5 x timeframe: {0}", gapCount);
            else
                Print("Gap diagnostics unavailable for this timeframe.");

            if (firstExported.HasValue)
            {
                Print("First exported: {0:yyyy-MM-dd HH:mm:ss} UTC",
                    firstExported.Value);

                Print("Last exported: {0:yyyy-MM-dd HH:mm:ss} UTC",
                    lastExported.Value);
            }

            if (exportedRows == 0)
            {
                Print("ERROR: No candles found in requested range.");
                Stop();
                return;
            }

            string safePrefix = MakeSafeFilePart(FileNamePrefix);
            string safeSymbol = MakeSafeFilePart(SymbolName);
            string safeTimeFrame = MakeSafeFilePart(TimeFrame.ToString());

            string fileName = string.Format(
                CultureInfo.InvariantCulture,
                "{0}_{1}_{2}_{3:yyyyMMdd}_{4:yyyyMMdd}_v{5}.csv",
                safePrefix,
                safeSymbol,
                safeTimeFrame,
                startDate,
                endDate.AddDays(-1),
                ExporterVersion);

            try
            {
                System.IO.File.WriteAllText(
                    fileName,
                    csv.ToString(),
                    new UTF8Encoding(true));

                Print("----------------------------------------");
                Print("EXPORT FILE WRITTEN");
                Print("File: {0}", fileName);
                Print("Exporter version: {0}", ExporterVersion);

                bool qualityWarnings =
                    duplicateCount > 0 ||
                    nonChronologicalCount > 0 ||
                    invalidOhlcCount > 0 ||
                    insufficientHistory;

                if (qualityWarnings)
                    Print("EXPORT RESULT: WRITTEN WITH DATA WARNINGS.");
                else
                    Print("EXPORT RESULT: WRITTEN; BASIC CHECKS PASSED.");

                Print("Historical OHLC and tick volume only.");
                Print("Historical bid/ask and spread are not included.");
            }
            catch (Exception ex)
            {
                Print("ERROR: CSV export failed: {0}", ex.Message);
            }

            Print("MarketDataCsvExporter finished.");
            Stop();
        }

        private TimeSpan GetExpectedInterval(string timeframe)
        {
            switch (timeframe)
            {
                case "Minute":
                    return TimeSpan.FromMinutes(1);

                case "Minute5":
                    return TimeSpan.FromMinutes(5);

                case "Minute15":
                    return TimeSpan.FromMinutes(15);

                case "Minute30":
                    return TimeSpan.FromMinutes(30);

                case "Hour":
                    return TimeSpan.FromHours(1);

                case "Hour4":
                    return TimeSpan.FromHours(4);

                case "Daily":
                    return TimeSpan.FromDays(1);

                default:
                    return TimeSpan.Zero;
            }
        }

        private string MakeSafeFilePart(string value)
        {
            if (string.IsNullOrWhiteSpace(value))
                return "data";

            foreach (char invalid in Path.GetInvalidFileNameChars())
                value = value.Replace(invalid, '_');

            return value.Replace(' ', '_');
        }
    }
}
