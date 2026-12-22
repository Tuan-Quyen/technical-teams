---
name: android-platform
description: "Rules for integrating a privileged service into an Android platform build: SELinux policy and AVC denials, seapp and service contexts, partitions and Treble, Android.bp / Soong, platform signing, privapp-permissions, init .rc, verification. Load when writing or reviewing sepolicy, Android.bp, .rc, allowlist XML or manifest permissions."
---

# android-platform — grant what the evidence shows, where the module lives

## When to load

android-platform when consulted; developer, code-reviewer and security when a diff touches sepolicy, `*_contexts`, `Android.bp`, `.rc`, `privapp-permissions*.xml` or manifest permissions.

## Principles

### 1. Read the denial field by field

**A rule answers one denial: source, target, class, permission.**

- In `avc: denied { open } for comm=… path=… scontext=u:r:A:s0 tcontext=u:object_r:B:s0 tclass=file permissive=0`: `A` acts, `B` is acted on, `tclass` and `{ }` are what was tried.
- First ask whether the access should happen, then whether the target has the wrong label (a generic type such as `system_data_file` or `default_prop` usually means a missing label, not a missing allow).
- `permissive=1` means it was only logged. `setenforce 0` (userdebug/eng) is for diagnosis; never ship a permissive domain.
- `audit2allow` output is a hint, never a patch. A silent `dontaudit` can hide a denial.

Test: can each new `allow` be traced to a denial or a documented need?

### 2. Own domain, own types

**Never widen `platform_app`, `system_app`, `priv_app` or a generic type: every app in it gets the permission.**

- App: `type mdm_app, domain;`, `app_domain(mdm_app)`, plus `typeattribute mdm_app coredomain;` when it ships on system, system_ext or product; then a `seapp_contexts` entry matching `user=`, `seinfo=`, `name=` (package or process name) to `domain=`; copy `type=` and `levelFrom=` from the entry the app matches today.
- `seinfo` comes from the signing certificate via `mac_permissions.xml`; the platform key already maps to `platform`.
- Native daemon: `type x, domain;`, `type x_exec, exec_type, file_type, system_file_type;` (`vendor_file_type` on vendor), `init_daemon_domain(x)`, and `typeattribute x coredomain;` when it runs from system or system_ext.
- A domain change also removes what the old domain gave: list those accesses and add them.

Test: which other processes gain anything from this diff? The answer must be none.

### 3. Every name is labelled

**Files, services and properties get their own type before they get a rule.**

- `file_contexts` labels paths; data types carry `data_file_type`; files that already exist need `restorecon`.
- A name registered with `ServiceManager`: `service_contexts`, `type x_service, service_manager_type;`, `add_service(owner, x_service)`, `allow client x_service:service_manager find;`. An app's bound `Service` registers nothing and needs none of these.
- Properties: `property_contexts` plus a property type declared with the matching macro (for example `system_internal_prop`); vendor properties use the `vendor.` prefixes.

Test: does any rule name a default or catch-all type?

### 4. Policy and module live in the same partition

**system / system_ext / product are the framework side; vendor and odm are updated separately (Treble).**

- Policy directories: `system_ext` → `SYSTEM_EXT_PRIVATE_SEPOLICY_DIRS` (public: `SYSTEM_EXT_PUBLIC_SEPOLICY_DIRS`), `product` → `PRODUCT_PRIVATE_SEPOLICY_DIRS` / `PRODUCT_PUBLIC_SEPOLICY_DIRS`, vendor → `BOARD_VENDOR_SEPOLICY_DIRS` (older trees `BOARD_SEPOLICY_DIRS`). Do not edit `system/sepolicy` for a product feature.
- Vendor policy may use only platform public types. Framework-to-vendor access goes through stable AIDL, not shared files or private types.
- "Vendor-level service" is not the vendor partition: an app that needs hidden platform APIs belongs on `system_ext`, not `vendor`.
- `neverallow` rules are enforced at build and by CTS: change the design, never the neverallow or the build's check.

Test: would a framework-only update break this policy or build?

### 5. Build flags grant power

**Ask for each of `certificate: "platform"`, `privileged: true`, `platform_apis: true` what needs it.**

- `android_app`: `certificate: "platform"` signs with the platform key (grants the platform's `signature` permissions); `privileged: true` installs to `priv-app`; `platform_apis: true` allows hidden APIs and replaces `sdk_version`; `system_ext_specific: true` / `product_specific: true` / `vendor: true` choose the partition.
- JNI: `cc_library_shared` named in the app's `jni_libs`, installed in the same partition; `header_libs: ["jni_headers"]`.
- AIDL used only inside the module: list the `.aidl` in `srcs`. Shared across modules or partitions: `aidl_interface` with versions.
- Files that must ship with the app (allowlist `prebuilt_etc`, libraries) are in `required` (or `jni_libs`), in the same partition.
- Avoid `android:sharedUserId="android.uid.system"`: it moves the app into the system uid.

Test: remove each flag in turn: what stops working? Nothing → drop it.

### 6. Privileged permissions are allowlisted

**A `privileged`-protected platform permission requested by a priv-app needs an entry, or a boot with enforcement fails.**

- `etc/permissions/privapp-permissions-<package>.xml` in the app's own partition: `<privapp-permissions package="…"><permission name="…"/>`.
- With `ro.control_privapp_permissions=enforce`, a missing entry can stop the device from booting (Android 9+). `log` is for finding them.
- List only permissions the manifest requests and the code uses.

Test: do the manifest's privileged permissions and the allowlist match exactly?

### 7. init services run in their own domain

**An `.rc` service is labelled through its executable, with the least user and capabilities.**

- `service name /system_ext/bin/name` with `class`, `user`, `group`, and only the needed `capabilities`; not `root` without a reason. Ship it with `init_rc` on the module.
- The domain comes from the `x_exec` label and `init_daemon_domain`; `seclabel` is for services whose executable cannot carry one.
- State start condition and restart behaviour (`disabled`, `oneshot`, triggers).

Test: does `ps -Z` show the intended domain, not `init` or a generic one?

### 8. Verified on a device, or NOT RUN

**A policy or build claim without output is a guess.**

| Check | Command |
|---|---|
| policy builds, neverallows pass | `m selinux_policy` |
| mode | `adb shell getenforce` |
| process and file labels | `adb shell ps -AZ`, `adb shell ls -Z <path>` |
| denials after exercising the feature | `adb logcat -b all -d \| grep avc`, `adb shell dmesg \| grep avc` |
| permissive domains in a built policy | `sepolicy-analyze <sepolicy> permissive` |
| install location, granted permissions | `adb shell dumpsys package <package>` |
| signer | `apksigner verify --print-certs <apk>` |

Test: is every check either shown with output or marked `NOT RUN`?

## Method

1. Fix the facts: partition, signing key, current domain, device or not.
2. Denials and needs → labels (3), then domain (2), then allows (1), in the right directory (4).
3. Build and permissions (5, 6, 7).
4. Verify (8), including a clean boot with no new denials.

## Done when

- Every rule and flag has its reason and evidence; no generic domain or type was widened; each check has output or `NOT RUN`.

## References

none
