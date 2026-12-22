---
name: android-native
description: "Rules for JNI and C/C++ on Android: JNIEnv and threads, references, pending exceptions, strings and arrays, native handle lifetime, RegisterNatives and R8, sanitizers, ABI and 16 KB pages. Load when writing or reviewing JNI, C or C++ code, or a Kotlin class that holds a native handle."
---

# android-native — the boundary checks nothing for you

## When to load

android-native when consulted; developer, code-reviewer and security when a diff touches `.c`, `.cc`, `.cpp`, `.h`, or a Kotlin `external` declaration or native handle.

## Principles

### 1. A JNIEnv belongs to one thread

**Never store or share a `JNIEnv*`; cache the `JavaVM*`.**

- A native-created thread calls `AttachCurrentThread` before JNI and `DetachCurrentThread` before it exits (a `pthread_key` destructor or RAII). Never detach a thread this code did not attach.
- `FindClass` on an attached native thread uses the system class loader and misses app classes: resolve classes in `JNI_OnLoad` and keep them as global refs.
- `jmethodID` / `jfieldID` may be cached; they are not references, and stay valid only while the class stays loaded (the global ref does that).

Test: for each callback from C++, which thread is it and who attached it?

### 2. Every reference has a known lifetime

**Arguments and returned objects are local refs: valid only on this thread, until the native method returns.**

- Keeping one past the call, or passing it to another thread → `NewGlobalRef`, with exactly one `DeleteGlobalRef`.
- In a loop or on an attached thread that never returns to Java, locals pile up: `DeleteLocalRef` or `PushLocalFrame` / `PopLocalFrame`.
- Compare references with `IsSameObject`, never `==`.

Test: does memory stay flat over 10,000 calls?

### 3. A pending exception stops JNI work

**After any call that can throw, check `ExceptionCheck()` and return.**

- With an exception pending only a few calls are allowed (check, describe, clear, release and delete functions). A callback from a native thread must clear and log it: no Java frame will.
- `ThrowNew` does not leave the C++ function: `return` after it.
- No C++ exception may leave a JNI function or a callback: catch at every entry point (including `std::bad_alloc`) and convert to a Java exception.

Test: force each JNI call and library call to fail: does the function return cleanly?

### 4. Strings and arrays are copied or pinned

**Every `Get` has its `Release` on every path.**

- `GetStringUTFChars` gives modified UTF-8 (supplementary characters as surrogate pairs, NUL as two bytes), not UTF-8. `NewStringUTF` on arbitrary bytes is invalid: pass `ByteArray` for real UTF-8 or binary data.
- Release modes: `0` copies back and frees, `JNI_COMMIT` copies back and keeps the buffer (release again), `JNI_ABORT` frees without copying. `Get/Set<Type>ArrayRegion` avoids the pairing.
- Between `GetPrimitiveArrayCritical` and its release: no other JNI call, no blocking.
- `NewDirectByteBuffer` does not own the memory: the native side keeps it alive as long as Java can use the buffer.

Test: does an early return skip a release?

### 5. A native handle is a Long with one owner

**One Kotlin class owns the pointer, implements `AutoCloseable`, and nothing else sees it.**

- `close()` is idempotent: it swaps the handle to 0 before freeing. Every method checks for 0 and throws `IllegalStateException`.
- `close()` racing a call in flight is a use-after-free: guard both with the same lock or reference count.
- No `finalize()`. A backstop is `java.lang.ref.Cleaner` (API 33+), whose action does not reference the owner.
- A handle never arrives from another process or an untrusted caller.

Test: a call after `close()` throws; a second `close()` does nothing; `close()` during a call waits for it or defers the free. Never a crash.

### 6. Native input is untrusted

**Validate on the native side what a Binder caller could influence.**

- Check nulls, `GetArrayLength`, offset + length without overflow, and `jlong` to `size_t` narrowing before any read or write. Bounded string operations; never a caller string as a format string.
- Keep the JNI layer thin: convert, validate, call the library, convert back.

Test: what happens with -1, `Int.MAX_VALUE`, an empty array and a null?

### 7. Export only what the VM needs

**Bind with `RegisterNatives` in `JNI_OnLoad`, or keep `Java_…` names exact.**

- `RegisterNatives` fails at load time on a mismatch; then only `JNI_OnLoad` need be exported (`-fvisibility=hidden`).
- With R8, keep every class, method and field native code looks up by name.
- Native wrappers of a third-party library do not expose its headers to Kotlin-facing code.

Test: does a minified release build still load and call back?

### 8. Build for the device, verify with checkers

**A run without a checker proves little.**

- CheckJNI (`adb shell setprop debug.checkjni 1`, then restart the app) for JNI misuse; HWASan (arm64) or ASan for memory errors.
- Ship every ABI the target devices use. No pointer in an `int`.
- 16 KB pages: never hard-code 4096 / `PAGE_SIZE` (use `getpagesize()` or `sysconf(_SC_PAGESIZE)`). NDK r28+ aligns by default; r27 and lower need `-Wl,-z,max-page-size=16384`; check prebuilt `.so` files with `llvm-objdump -p` (LOAD `align 2**14` or higher).

Test: which of these ran, with what output? The rest is listed as not run.

## Method

1. List resources crossing the boundary and give each an owner, a thread and an error path (1, 2, 4, 5).
2. Walk each entry point: exceptions (3), input (6).
3. Check binding and build (7, 8).
4. Tests: C++ logic in a native unit test on the host where it builds; the Kotlin wrapper's closed-handle and error paths; boundary behaviour on a device or emulator with CheckJNI, otherwise listed as not run.

## Done when

- Every resource has one owner and a release on every path; every entry point handles pending and C++ exceptions.

## References

none
