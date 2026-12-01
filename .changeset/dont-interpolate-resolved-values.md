---
'@expo/steps': patch
---

Stop evaluating placeholders that appear inside already interpolated values, such as step outputs. Nested references like `${ steps.${{ env.ID }}.out }` are no longer supported.
