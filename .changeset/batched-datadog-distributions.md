---
'@expo/build-tools': patch
---

Send `Datadog.distribution` samples in batches of up to 100, with limits on queued samples and on uploads in flight, a single drain deadline when the job finishes, and a counted `eas.metrics.dropped_samples` metric for samples that do not fit.
