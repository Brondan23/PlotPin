# PlotPin Glossary

Settled terms that the code and docs use with exactly one meaning. Add a term only
when it has already caused a real ambiguity; define behavior, not implementation.

| Term | Meaning |
|---|---|
| **Hydratable** | A campaign file the app can load into a live Campaign: it parses, matches the frozen schema, every referenced asset path stays inside the campaign folder, and it has no hard integrity finding. Quarantine-class findings do not make a file non-hydratable. |
| **Hard integrity finding** | A referential-integrity defect with no in-place repair that preserves meaning — a duplicate id or a party position naming a missing Map. The file cannot be hydrated; the loader falls back to the backup or Safe Mode. |
| **Quarantine-class finding** | A referential-integrity defect the loader can repair without inventing data — a dangling reference to a missing entity. The reference is removed, one disposition is written to the recovery report, and the Campaign still hydrates. |
