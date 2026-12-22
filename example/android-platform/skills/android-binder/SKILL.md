---
name: android-binder
description: "Rules for Binder/AIDL and privileged Android components in Kotlin: pool threads, oneway, caller identity and permissions, client and service death, AIDL compatibility, lifecycle, Device Policy without GMS. Load when writing or reviewing .aidl, Service, ContentProvider, BroadcastReceiver or manifest changes."
---

# android-binder — every IPC method is concurrent, hostile and mortal

## When to load

android-binder when consulted; developer, code-reviewer and security when a diff touches `.aidl`, a Service / Provider / Receiver, or `AndroidManifest.xml`.

## Principles

### 1. Incoming calls are concurrent

**A call from another process runs on a Binder pool thread, at the same time as other calls.**

- Shared state needs a lock, a thread-safe structure or one owner dispatcher. A call from the same process runs directly on the caller's thread.
- The pool is small and shared by the whole process: no unbounded wait (`runBlocking`, a latch, a lock held across an outgoing call) in a stub method. Outgoing Binder calls can re-enter: hold no lock across them.
- Never call a slow or remote method from the main thread. `onBind`, `onReceive` and service lifecycle callbacks run on the main thread.

Test: name the thread of every method and what guards each field it writes.

### 2. oneway means no answer

**A `oneway` call returns before the work runs; the caller learns nothing about the result.**

- `void` only, no `out` / `inout`. An exception in the implementation never reaches the caller: report results through a callback interface.
- Remote `oneway` calls to one Binder object are delivered one at a time, in order; calls to different objects may run concurrently. In-process calls are synchronous.
- A slow `oneway` handler queues the calls behind it, and async calls have only part of the transaction buffer: bound the rate. `Binder.getCallingPid()` is 0 in a `oneway` call.

Test: does the caller still behave correctly if the work fails or has not run yet?

### 3. Read the caller's identity first, on the Binder thread

**`getCallingUid()` / `getCallingPid()` describe the caller only on the Binder thread during the call.**

- After a hop (coroutine dispatch, `Handler.post`, executor) they return this process's own ids, so a late check passes for everyone. Check permission and capture the uid before the hop.
- Calling into the system on the service's own authority: `val token = Binder.clearCallingIdentity()`, then `try { } finally { Binder.restoreCallingIdentity(token) }`. Check the caller before clearing.
- Every exported entry point is guarded by a `signature` or `signature|privileged` permission defined by the service. AIDL methods and provider operations check it in code with `enforceCallingPermission(...)` or `enforcePermission(perm, callingPid, callingUid, msg)` on the captured ids. `enforceCallingOrSelfPermission` also passes for the service itself.
- `onReceive`, `onBind` and `onStartCommand` do not run in the caller's transaction: calling ids there are not the sender's and `enforceCallingPermission` throws. Guard them with `android:permission` in the manifest, or the `broadcastPermission` argument of `registerReceiver`. On `<service>` it covers start and bind, not individual methods.
- `signature|privileged` also admits privileged apps signed with another key; use `signature` if only same-key clients may call.
- A package name from the caller is untrusted: compare it with `packageManager.getPackagesForUid(uid)` (several packages can share a uid). Pin a signer with `hasSigningCertificate`.
- uid identifies app and Android user: decide what a caller from a secondary user or work profile may do.

Test: what does this method do when called by an unprivileged app that wrote its own copy of the `.aidl`?

### 4. Either side can die

**Every proxy call can throw, and every registration can be orphaned.**

- A two-way call throws `RemoteException` (`DeadObjectException` when the host died). Catch it at each call into another process.
- Client callbacks go in a `RemoteCallbackList`; pair `beginBroadcast()` with `finishBroadcast()` and never run two broadcasts at once. Otherwise `linkToDeath` and release per-client state in the `DeathRecipient`.
- Client side: `onServiceDisconnected` keeps the binding and may reconnect; after `onBindingDied` unbind and bind again; `onNullBinding` still needs `unbindService`.

Test: kill the client, then the service, mid-call: what leaks and what recovers?

### 5. Only small data and known errors cross

**The transaction buffer is about 1 MB, shared by all transactions in progress in the process.**

- Large or unbounded data (lists of apps, logs, bitmaps) → paging, `ParcelFileDescriptor` or `SharedMemory`; else `TransactionTooLargeException`.
- A received file descriptor shares its offset with the sender, who can also change the file: read with `pread` from an explicit offset, bound the size, close it.
- Only some exceptions reach the caller as themselves (`SecurityException`, `IllegalArgumentException`, `IllegalStateException`, `NullPointerException`, `UnsupportedOperationException`, `BadParcelableException`, `ServiceSpecificException` where the API is available). Map other failures to one of these or to a result code; no secrets or internal paths in messages.

Test: what is the largest payload, and what does the client receive for each failure?

### 6. A released AIDL interface only grows

**Clients built against an older `.aidl` keep calling it.**

- Add methods at the end; never remove, reorder or change a signature (transaction codes follow declaration order unless set explicitly).
- Unstable AIDL parcelables must match on both sides. Across partitions or separately updated APKs use stable AIDL (`aidl_interface`): frozen versions under `aidl_api/`, fields appended only, `-freeze-api` to release.
- A client may meet an older service: handle the unimplemented method, or gate on `getInterfaceVersion()`.

Test: does an old client still work against the new service, and a new client against the old one?

### 7. Components state their exposure and survive restarts

**Nothing is exported by accident, and no state assumes the process stays alive.**

- Set `android:exported` explicitly; exported components carry a permission. Bind with an explicit intent (implicit `bindService` throws). Validate every extra, `Uri` and selection.
- `ContentProvider`: separate read and write permissions, parameterised queries with a fixed projection map, canonical path check in `openFile`. Its `onCreate` runs on the main thread at process start.
- Receivers: `onReceive` is short (`goAsync()` for a little more); runtime registration on Android 14+ passes `RECEIVER_EXPORTED` or `RECEIVER_NOT_EXPORTED`; sensitive broadcasts name a package or a receiver permission.
- A foreground service declares `foregroundServiceType` and its permission (Android 14+). Before first unlock, only `directBootAware` components with device-protected storage run.
- Service coroutines live in a scope cancelled in `onDestroy` (`SupervisorJob`), never `GlobalScope`.
- Clients on Android 11+ need a `<queries>` entry to see the service's package.

Test: after process death and reboot, is the state still right?

### 8. Device policy needs a role, not only a privilege

**Many `DevicePolicyManager` calls require device owner or profile owner; being privileged or platform-signed does not make an app one.**

- Name the required role per API from its documentation; handle `SecurityException` when the role is absent. State how the device gets a device owner (provisioning, or `dpm set-device-owner` in development).
- Without GMS there is no FCM, Play Store or Play services: push, install (`PackageInstaller`), update and integrity checks need their own path.

Test: does any code path or library assume Play services or a role the app may not hold?

## Method

1. List entry points: AIDL methods, provider operations, broadcast actions, lifecycle callbacks.
2. For each: thread (1), oneway (2), caller check (3), death (4), size and errors (5).
3. For the interface and manifest: compatibility (6), exposure (7), role (8).
4. Tests: a denied caller, an allowed caller, parallel calls, a dead client, an oversized or malformed input. Logic behind the stub is unit tested with the uid passed in. Robolectric's `checkCallingPermission` / `enforceCallingPermission` check the test process itself (seen in 4.18.1): use `enforcePermission` with the calling ids there, and set the caller with `ShadowBinder.setCallingIdentityForCurrentThread`; real caller and death behaviour needs a device (instrumentation test) and is otherwise listed as not run.

## Done when

- Every entry point has its thread, caller check, death behaviour and a test or a not-run note.

## References

none
