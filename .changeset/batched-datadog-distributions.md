---
'@expo/build-tools': patch
---

Send `Datadog.distribution` samples in batches of up to 100, with limits on queued samples and on uploads in flight, and a single drain deadline for metric and log uploads when the job finishes. Job run, device run session and sandbox targets get a counted `eas.metrics.dropped_samples` metric for samples that do not fit.
