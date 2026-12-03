import { UserError } from '@expo/eas-build-job';
import { BuildStepInput, BuildStepInputValueTypeName } from '@expo/steps';

/** A language, an optional script and an optional region, such as `de`, `de-DE` or `zh-Hans-CN`. */
const DEVICE_LOCALE_PATTERN = /^[a-z]{2,3}(?:-[A-Z][a-z]{3})?(?:-(?:[A-Z]{2}|\d{3}))?$/;
/**
 * The same shape in any letter case. The input is checked too, because canonicalization can turn a
 * tag with a variant into a plain language: `hy-arevmda` becomes `hyw`.
 */
const DEVICE_LOCALE_INPUT_PATTERN = /^[a-z]{2,3}(?:-[a-z]{4})?(?:-(?:[a-z]{2}|\d{3}))?$/i;

/**
 * The `locale` input: the device language and region as a BCP 47 tag, such as `de-DE`. The
 * simulator or emulator gets it before its first boot, so the whole system starts in it.
 */
export function createDeviceLocaleInputProvider(): ReturnType<
  typeof BuildStepInput.createProvider
> {
  return BuildStepInput.createProvider({
    id: 'locale',
    required: false,
    allowedValueTypeName: BuildStepInputValueTypeName.STRING,
  });
}

/**
 * Returns the canonical tag of a `locale` input, for example `de-de` gives `de-DE`, or undefined
 * when the input is omitted or blank. Only a language with an optional script and region is
 * accepted, because iOS and Android both understand that form.
 */
export function parseDeviceLocaleInput(value: unknown): string | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  const locale = String(value).trim();
  if (!locale) {
    return undefined;
  }
  let canonicalLocale: string | undefined;
  if (DEVICE_LOCALE_INPUT_PATTERN.test(locale)) {
    try {
      [canonicalLocale] = Intl.getCanonicalLocales(locale);
    } catch {
      // A tag that Intl cannot canonicalize is rejected below.
    }
  }
  if (
    !canonicalLocale ||
    !DEVICE_LOCALE_PATTERN.test(canonicalLocale) ||
    // `und` (undetermined) is a valid tag, but not a language that a device can use.
    canonicalLocale.split('-')[0] === 'und'
  ) {
    throw new UserError(
      'EAS_DEVICE_LOCALE_INVALID_INPUT',
      `Invalid device locale "${locale}". Use a BCP 47 language tag with an optional script and region, such as "de-DE" or "pt-BR".`
    );
  }
  return canonicalLocale;
}
