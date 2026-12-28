import { z } from 'zod';

export const GradleVariantZ = z.object({
  projectDir: z.string(),
  projectPath: z.string(),
  variant: z.string(),
});

export const GradleVariantsZ = z.array(GradleVariantZ);
