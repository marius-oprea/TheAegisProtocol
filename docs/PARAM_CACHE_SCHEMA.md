# Parameter Deduplication & Registry Schema: TheAegisProtocol

- **Storage File:** `C:\TheAegisProtocol\cache\<Strategy>_<Symbol>_<Timeframe>_registry.json`
- **Hash Key:** First 16 hex characters of SHA-256 over canonical sorted JSON (floats rounded to 6 decimals, coupled SL sizing parameters synchronized).
- **Record States:**
  - `REJECTED_IS` — Evaluated during GA sweep (`isStats` stored), did not pass initial IS filter.
  - `IS_CANDIDATE` — Passed IS filter (or promoted via `promote-candidates.js`), queued for Stage 2–5 deep validation.
  - `windowCache` — Temporary per-year WFO checkpoint map (`W1`..`W7`) stored during validation and cleared once complete.
  - `AEGIS_APPROVED` — Passed all 5 gates (7-Year WFO >= 5/7 profitable years, Pure 2025–2026 OOS PF >= 1.25 & DD <= 22%, Neighborhood Stability >= 75% neighbors & >= 65% retention, 1,000-Path Stationary Block-Bootstrap MC & Cost Stress) -> exported to `Vault\<Strategy>\<Symbol>\<TF>\approved_cbotsets\`.
  - `REJECTED` — Completed Stage 2–5 deep validation (`aegisScore` stored) but failed one or more robustness gates.
