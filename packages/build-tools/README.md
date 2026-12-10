# @expo/build-tools

`@expo/build-tools` is the core library for the EAS Build service. It implements the build process for React Native projects and for managed Expo applications.

## Repository

https://github.com/expo/eas-cli/tree/main/packages/build-tools

## iOS local egress

Serve-sim owns the resident iOS guard, its policy, native self-check and boot
resources. Build-tools keeps the tunnel, host system proxy, handoff and transport
cleanup. New cold sessions use the latest serve-sim release by default and require
resident egress support when local egress is active. Adoption and recovery use
the version recorded by the launcher. Local-egress jobs select blocking.
Ordinary jobs that adopt a resident boot or retry that device after warm cleanup
select pass-through. Ordinary cold previews can still attach without enabling
resident egress or replacing a live Simulator boot.

Standalone Simulator startup uses a temporary serve-sim, checks its authenticated
policy status, then stops that server while retaining the guard for the boot.
Cloning enrolls each exact device separately when local egress is active. A
local-egress preview must select one Simulator. Existing connections stay open
when blocking is enabled, and resident boot resources remain until confirmed
boot death. Reboot and legacy camera reinjection restrictions still apply.

The iOS native guard and its validation harness live in expo-device-hub's
`Sources/ServeSimEgressGuard`. The shared event relay here serves Android's fence;
resident iOS denial events do not currently have the old per-destination log relay.
