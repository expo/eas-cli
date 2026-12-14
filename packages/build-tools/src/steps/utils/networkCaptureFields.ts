import { UserError } from '@expo/eas-build-job';
import {
  type BuildRuntimePlatform,
  BuildStepInput,
  BuildStepInputValueTypeName,
} from '@expo/steps';
import { getDeviceSessionPlatform } from '../../utils/deviceSessionPlatform';

/** The inputs that turn on network capture for a simulator session. */
export function createNetworkCaptureInputProviders(): ReturnType<
  typeof BuildStepInput.createProvider
>[] {
  return [
    BuildStepInput.createProvider({
      id: 'network_capture',
      required: false,
      allowedValueTypeName: BuildStepInputValueTypeName.BOOLEAN,
    }),
    BuildStepInput.createProvider({
      id: 'network_capture_fields',
      required: false,
      allowedValueTypeName: BuildStepInputValueTypeName.JSON,
    }),
  ];
}

/** A JSON step input is whatever the workflow author wrote, so its shape has to be checked. */
export function parseNetworkCaptureFieldsInput(value: unknown): string[] {
  if (value === undefined) {
    return [];
  }
  if (!Array.isArray(value) || !value.every(field => typeof field === 'string')) {
    throw new UserError(
      'EAS_NETWORK_CAPTURE_INVALID_INPUT',
      'Input "network_capture_fields" must be an array of strings.'
    );
  }
  return value;
}

export function parseNetworkCaptureInputs(
  {
    networkCapture,
    networkCaptureFields,
  }: { networkCapture?: unknown; networkCaptureFields?: unknown },
  { runtimePlatform, env }: { runtimePlatform: BuildRuntimePlatform; env?: NodeJS.ProcessEnv }
): { networkCapture: boolean; networkCaptureFields: string[] } {
  const fields = parseNetworkCaptureFieldsInput(networkCaptureFields);
  if (fields.length > 0 && networkCapture !== true) {
    throw new UserError(
      'EAS_NETWORK_CAPTURE_INVALID_INPUT',
      'Input "network_capture_fields" narrows what a recording keeps, so it needs "network_capture: true". Turn capture on, or drop "network_capture_fields".'
    );
  }
  if (networkCapture === true && getDeviceSessionPlatform(runtimePlatform, env) !== 'ios') {
    throw new UserError(
      'EAS_NETWORK_CAPTURE_INVALID_INPUT',
      `Input "network_capture" records traffic through serve-sim on an iOS simulator, and this session runs on ${runtimePlatform}. Run the session on an iOS simulator, or drop "network_capture".`
    );
  }
  return { networkCapture: networkCapture === true, networkCaptureFields: fields };
}
