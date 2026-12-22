# Android platform squad

Bộ agent và skill cho repo một service Android đặc quyền trên thiết bị không GMS (Kotlin, Binder/AIDL, JNI, SELinux, Soong), dùng cùng plugin `technical-team` 0.46.0.

| Thành phần | Nội dung |
|---|---|
| `agents/android-binder.md` | AIDL, Service/Provider/Receiver, thread, kiểm tra người gọi, Device Policy |
| `agents/android-native.md` | JNI, C/C++, vòng đời bộ nhớ |
| `agents/android-platform.md` | SELinux, Android.bp, ký platform, privapp-permissions, init `.rc` |
| `skills/<tên>/SKILL.md` | luật tương ứng, dùng cho agent trên và cho developer, code-reviewer, security |
| `team.json` | gọi thêm gate `security` khi diff chạm policy, AIDL, C/C++, manifest, `.rc`, `Android.bp`, `*Service.kt`, `*Provider.kt`, `*Receiver.kt` |

Cả ba agent chỉ **tư vấn** (consult), không viết code: hook của plugin không nhận agent của dự án, nên code do chúng viết sẽ không có gate, không chuyển trạng thái ticket và không bị chặn commit/push.

## Dùng trong repo service

Chép file vào repo service (một git repo, đã có plugin `technical-team`), chạy tại gốc repo. `cp -i` hỏi trước khi ghi đè: file đã có (nhất là `.team/team.json`) thì trả lời `n` rồi gộp tay.

```bash
SRC=/đường/dẫn/technical-teams/example/android-platform
mkdir -p .claude/agents .claude/skills .team
cp -i $SRC/agents/*.md .claude/agents/
cp -Ri $SRC/skills/. .claude/skills/
cp -i $SRC/team.json .team/
```

## Thêm vào CLAUDE.md của repo service

Phần này chép nguyên văn:

```markdown
## Android squad

- Project agents `android-binder`, `android-native`, `android-platform` are consult only: spawn them with `Write: none` and paste the answer under Constraints. Never use one to replace a builder or a gate.
- When briefing developer, code-reviewer or security, list on the `Tools:` line every skill whose files the step touches:
  - skill `android-binder`: `*.aidl`, `*Service.kt`, `*Provider.kt`, `*Receiver.kt`, `AndroidManifest.xml`
  - skill `android-native`: `*.c`, `*.cc`, `*.cpp`, `*.h`, Kotlin files with `external fun`
  - skill `android-platform`: `sepolicy/**`, `*.te`, `*_contexts`, `Android.bp`, `*.rc`, `privapp-permissions*.xml`, `AndroidManifest.xml`
- SELinux and Soong rules are reviewed, not built: report anything not executed as NOT RUN.
```

## Giới hạn

- **Một git repo.** Gate lấy từ `git diff` trong thư mục làm việc của phiên, chỉ cho repo đó. Đã kiểm tra trên 0.46.0: builder sửa file ở một git repo khác (kiểu bố cục AOSP) thì không có gate và không có cảnh báo, `always` cũng không giúp. Cách làm: mở Claude bên trong git repo của service; story trải nhiều repo thì thêm `+security` vào yêu cầu và liệt kê mọi repo bị sửa trong brief.
- **SELinux và Soong chỉ được review**: squad không build và không chạy trên thiết bị; phần chưa chạy được ghi `NOT RUN`.
- **Việc chọn skill là ở mức prompt** (đoạn CLAUDE.md trên), hook không bắt buộc.
- Mẫu đường dẫn dựa vào tên file: class IPC viết bằng Java hoặc tên khác (`*ServiceImpl.kt`) không tự gọi `security`; thêm mẫu vào `team.json` hoặc gõ `+security`.

## Ví dụ yêu cầu

```
/technical-team:feature Thêm method AIDL setCameraDisabled(boolean) vào DevicePolicyService, chỉ client ký platform được gọi; nêu rõ quyền, privapp-permissions và SELinux cần thêm. +security
```
