import { z } from 'zod';

const GradleVariantZ = z.object({
  projectDir: z.string(),
  projectPath: z.string(),
  variant: z.string(),
});

export type GradleVariant = z.output<typeof GradleVariantZ>;

export const GradleVariantsZ = z.array(GradleVariantZ);

export const PackagedVariantZ = GradleVariantZ.extend({
  applicationId: z.string().nullable(),
  versionName: z.string().nullable(),
  versionCodes: z.array(z.number().nullable()),
});

export type PackagedVariant = z.output<typeof PackagedVariantZ>;
