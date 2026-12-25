# technical-team

<img src=".github/assets/hero.png" alt="technical-team: Plugin Claude Code gồm một team kỹ thuật gọn nhẹ, với nhân vật team-developer, team-orchestrator và team-qa" width="100%">

Plugin Claude Code gồm một team kỹ thuật gọn nhẹ:

- **Orchestrator (`team-orchestrator`)**: điều phối — phân loại yêu cầu, chọn pipeline, spawn agent tuần tự hoặc song song, giữ trạng thái chạy của từng story trong `.team/stories/<KEY>.json` để làm tiếp được khi session bị limit hoặc mở session mới. Trạng thái ticket/issue do hook ghi theo sự kiện, không agent nào ghi tay.
- **13 agent chuyên môn**: mỗi agent một vai trò, prompt ngắn, ghi đúng file của mình theo template.
- **12 lệnh**: `run` (giao cho orchestrator tự phân loại) + `triage` (xếp hạng issue, gom batch chạy song song) + `standup` (báo cáo tiến độ sprint) + `retrospect` (nhìn lại các phiên đã chạy, đề xuất sửa team) + `control` (hub của project: xem mọi việc, chuyển trạng thái, chạy batch và fix) + 7 pipeline. `run`, `feature`, `new` là pipeline **cha**; `fix`, `review`, `test`, `infra`, `release`, `standup` là **khối**: chạy riêng được, và được pipeline cha ghép vào làm một bước (`review` (as a step: gate), `fix` (as a step: findings)…).
- **Màu phân loại agent**: mỗi agent có một `color:` trong frontmatter (nhãn trong UI + badge khi orchestrator spawn).
- **9 template** trong `plugins/team/templates/`, chia folder theo loại (`core/`, `requirements/`, `design/`, `adr/`).
- **`run-kit`**: tài liệu tra cứu khi chạy team — roster, các lệnh pipeline, cách viết brief, workspace `.team/`, handoff. Orchestrator nạp khi cần; không tự spawn ai.
- **5 skill** nạp khi cần: `plan` (thiết kế + ticket + lập sprint: ai tham gia bước nào, xếp theo priority, vừa mục tiêu sprint), `test-process` (dev-test của qa: phạm vi từng mode, dựng và dùng lại trạng thái test), `retrospect` (playbook audit team: nguồn, ngưỡng tín hiệu, luật evidence, report, tự phản biện; kèm script `retro-miner.mjs` đọc transcript), `triage-board` (gom issue thành batch, dựng trang báo cáo bằng script `triage-board.mjs`, chạy mỗi batch một session), `control-center` (trang điều khiển và Main Session; mọi lệnh do script `control.mjs` chạy, kiểm chứng rồi ghi nhật ký; `hub.mjs` là server trên máy).

<img src=".github/assets/pipeline.png" alt="/technical-team:fix, sửa bug: debugger tái hiện và tìm nguyên nhân rồi chuyển cho người sửa (không có bug thì bạn đóng story); hợp đồng là regression test theo triệu chứng; developer viết test fail trước rồi sửa; orchestrator tự chạy build, lint, test; code-reviewer song song với các gate mà diff gọi (security, dba, qa smoke); FAIL thì sửa một lô, tối đa 3 vòng; mọi gate PASS thì hook đóng story.">

Plugin không gắn với ngôn ngữ hay framework nào: agent tự đọc stack, convention và lệnh build/test của repo.

## Cài đặt

Repo `https://github.com/Tuan-Quyen/technical-teams` là một marketplace (`technical-team-marketplace`); plugin nằm ở `plugins/team/`.

| Mục đích | Lệnh |
|---|---|
| Thêm marketplace | `claude plugin marketplace add Tuan-Quyen/technical-teams` |
| Cài cho mọi project | `claude plugin install technical-team@technical-team-marketplace --scope user` |
| Cài cho một repo (cả team) | trong repo: thêm `--scope project` cho cả hai lệnh trên |
| Cập nhật | `claude plugin marketplace update technical-team-marketplace` rồi `claude plugin update technical-team@technical-team-marketplace` |
| Gỡ | `claude plugin uninstall technical-team@technical-team-marketplace` |

Repo private: máy cài cần quyền đọc repo qua git (ví dụ `gh auth login`).

## Hai cách chạy orchestrator

| Cách | Lệnh | Khi nào |
|---|---|---|
| Orchestrator là session chính | `claude --agent technical-team:team-orchestrator` | làm việc cả ngày với team; mọi yêu cầu đi qua orchestrator |
| Gọi từng lần | `/technical-team:run <yêu cầu>` hoặc một pipeline cụ thể | session bình thường, chỉ thỉnh thoảng cần team |

Orchestrator phải chạy ở session chính: subagent không spawn được subagent khác.

**Tiếp tục sau khi bị limit hoặc mở session mới:** gõ `/technical-team:run` (không tham số). Orchestrator đọc mục **Running** của `.team/TASKS.md` (sinh từ `.team/stories/`) và làm tiếp từ cột **Next**.

## Lệnh

| Lệnh | Vấn đề |
|---|---|
| `/technical-team:run` | bất kỳ; orchestrator tự phân loại (trống = resume) |
| `/technical-team:feature` | làm tính năng: intake hỏi tới khi hợp đồng rõ, test chấp nhận viết trước, gate theo diff (`+security`, `+qa`, `-qa` để ép) |
| `/technical-team:fix` | sửa bug: intake chốt hợp đồng, debugger tìm nguyên nhân (bỏ qua khi nguyên nhân đã rõ), regression test fail trước rồi sửa; `fix I3` sửa issue trên board, trạng thái do hook cập nhật |
| `/technical-team:review` | review diff, không sửa code; finding còn mở khi kết thúc → qa nhập thành issue (P3 tới khi `triage`), không mất |
| `/technical-team:test` | bổ sung và chạy test cho AC của story (không exploratory) |
| `/technical-team:infra` | CI/CD, Docker, deploy |
| `/technical-team:release` | kiểm tra sẵn sàng phát hành, GO/NO-GO; issue mở blocker/critical/P1 → NO-GO trừ khi bạn chấp nhận; release notes có Known issues |
| `/technical-team:new` | project mới từ ý tưởng/PRD |
| `/technical-team:triage` | xếp hạng issue (nhận thêm file/list rời), gộp trùng, bạn chọn cái để fix. `/run` tự dùng khi bạn đưa nhiều bug/issue một lúc. Sau đó script gom issue thành batch chạy song song và dựng trang báo cáo; `run B1 B3` hoặc `run all` chạy mỗi batch trong một session + worktree riêng, `merged B1` mở khóa batch phụ thuộc (mục [Triage theo batch](#triage-theo-batch)) |
| `/technical-team:control` | hub của project: xem toàn bộ công việc, chuyển trạng thái, chạy batch hoặc chạy fix từng issue, merge; `status` / `log` trả lời ngay trong chat |
| `/technical-team:retrospect` | nhìn lại 7–30 ngày (mặc định 14) các phiên Claude Code dùng **phiên bản plugin hiện tại** (bản cũ bị bỏ qua): `team-retrospector` đọc transcript local, đối chiếu với file của plugin, so metric với lần retro trước (Δ theo version) rồi đề xuất thêm/bớt/sửa agent, skill, command, hook, tool kèm evidence; bạn chọn cái để áp dụng. Report ngắn (≤ 600 từ, paste được vào prompt) `.team/retrospect/<ngày>/retrospect.md`: đề xuất new / update / delete chia theo Agents · Skills · Commands, mỗi đề xuất có Why · Improves which part · Workflow · Committed improvement (metric hiện tại → mục tiêu); draft đầy đủ ở `drafts/`, diff ở `changes.md`; không sửa plugin |
| `/technical-team:standup` | báo cáo do code sinh (`team-state.mjs report`): xong / đang làm / bị chặn / treo, tiến độ sprint (ticket xong / tổng); pm chỉ vào khi có tín hiệu. `close` = đóng sprint (pm review → lưu việc đã xong vào archive), `plan [<tuần>] [<mục tiêu/epic>]` = lập sprint theo skill `plan` (ba → architect → pm) và chỉ mở khi bạn OK |

<img src=".github/assets/pipeline-feature.png" alt="/technical-team:feature, một luồng: hợp đồng (phạm vi, test chấp nhận); ba, designer, architect, pm chỉ khi trigger gọi; developer viết test trước rồi code; orchestrator tự chạy check; code-reviewer song song với security, dba, qa khi diff chạm tới; writer khi đổi usage hoặc API.">

<img src=".github/assets/pipeline-review-release.png" alt="/technical-team:review: code-reviewer chạy song song với security, thêm dba khi diff có migration; không sửa code. /technical-team:release: qa, security, devops chạy song song, thêm dba khi có migration; sau đó writer viết release notes, rồi ra quyết định GO hoặc NO-GO.">

<img src=".github/assets/pipeline-new.png" alt="/technical-team:new, project mới từ ý tưởng hoặc PRD: ba, rồi architect chạy song song với designer (khi có giao diện), rồi pm chia milestone. Mỗi milestone chạy một luồng như feature; có lỗi thì sửa và quay lại developer. Cuối cùng chạy infra và release.">

<img src=".github/assets/pipeline-triage.png" alt="/technical-team:triage, xếp hạng issue rồi chạy theo batch: qa đánh giá mức độ nghiêm trọng, ba và architect (thêm security) chỉ tư vấn cho issue P1 hoặc chạm auth, thanh toán; pm đặt độ ưu tiên; script gom issue thành batch và dựng trang báo cáo Kanban; bạn chọn batch để chạy; các batch chạy song song, mỗi batch một session và worktree riêng; merge theo lời bạn, rồi batch phụ thuộc mở khóa.">

`→` là tuần tự, `∥` là song song.

### Triage theo batch

`/technical-team:triage` xếp hạng xong thì **script** (`triage-board.mjs`, không phải agent) làm phần còn lại:

| Bước | Ai làm | Kết quả |
|---|---|---|
| Gom batch | script: issue chung file luôn cùng batch, rồi gom theo khu vực (tối đa 6 issue), batch chờ nhau thì gộp | batch chạy song song không giẫm file; batch phụ thuộc bị khóa |
| Báo cáo | script dựng `.team/triage/index.html` từ template + tóm tắt markdown | bảng Kanban theo trạng thái (đang chờ, sẵn sàng, đang chạy, chờ merge, xong): kéo batch sang cột kế để chạy hoặc merge, kéo issue để chuyển batch; tab "Đường chạy" nối batch bị chặn với issue nó chờ; tab danh sách; mỗi batch có trạng thái và báo cáo (đạt/lỗi, thời gian, commit, số file đổi), mỗi issue có kết quả kèm bằng chứng; bấm issue để xem mô tả, file, phụ thuộc; chọn nhiều issue để đổi ưu tiên, chuyển batch, đóng rồi gửi một lần |
| Chạy | bạn bấm nút trên trang hoặc gõ `run B1 B3` | mỗi batch một session, một worktree, một nhánh; commit trên nhánh đó, không push, không merge |
| Thu kết quả | script đọc trạng thái issue từ story trên nhánh (do hook ghi sau khi gate PASS) | chờ merge / lỗi kèm lý do; chạy lại chỉ phần lỗi |
| Merge | theo lời bạn, rồi `merged B1` | issue rời backlog, batch phụ thuộc mở khóa |

Issue **chỉ kiểm tra** (chạy thử thật, audit) có loại `check`: không tạo story, qa kiểm rồi bạn đóng là "đã kiểm, đạt"; phần chưa chạy được vẫn mở. Issue cần app đang chạy, đã đăng nhập hay thiết bị thì ghi ở `needs`: batch hỏi bạn trước khi bắt đầu.

Mở session tự động cần app Claude Code desktop; ở terminal, lệnh in sẵn prompt để bạn tự mở `claude --worktree`.

### Trung tâm điều khiển

`/technical-team:control` mở **trang riêng của project, chạy ngay trên máy bạn** (`localhost`, một server Node nhỏ, không đăng lên claude.ai): nhìn được toàn bộ công việc, chuyển trạng thái và chạy ngay trên đó, không phải soạn prompt. Mở nó trong khung trình duyệt của Claude Desktop, cạnh khung chat. Thêm issue, sửa nội dung và trả lời câu hỏi thì làm trong chat; trang chỉ báo có việc đang chờ.

- **Đổi trạng thái, merge, hủy:** server làm ngay trên `.team/` và git thật, không cần Claude.
- **Chạy batch, fix, làm tiếp story, triage:** phiên chat để sẵn một lệnh chờ chạy ngầm; bạn bấm thì lệnh đó kết thúc và gọi phiên chat dậy làm. Phiên chat đang bận thì lệnh xếp hàng.

| Màn | Làm được |
|---|---|
| Tổng quan | thanh trạng thái các batch; **Cần bạn** (batch lỗi hoặc kẹt, câu hỏi, chờ merge, phát hiện mới) kèm nút Triage; **Nên chạy tiếp** theo ưu tiên; **Đang chạy** kèm thời gian; **Đã hoàn thành** thu gọn, có nút dọn vào kho lưu trữ |
| Board | dạng list hoặc dạng cột; chạy batch, chạy fix một issue, chạy lại phần lỗi, merge, hủy; bấm issue để xem và chuyển trạng thái |
| Story | xem gate, finding, ticket; bấm một ticket để xem mô tả, tiêu chí xong, file, finding; chuyển trạng thái ticket, làm tiếp story |
| Tài liệu | đọc ADR, requirement, thiết kế, `docs/` |
| Nhật ký | mọi lệnh kèm kết quả thật (`.team/control/events.jsonl`) |

- **Chạy batch:** prompt do script viết sẵn, Main Session mở session cho batch (app có thể hỏi bạn bấm Start) rồi đưa kết quả về trang. Trang chỉ báo "đang chạy" khi session đã mở thật.
- **Tự nối:** `run`, `feature`, `fix`, `infra`, `new`, `triage` mở hub và nối với nó lúc bắt đầu. Trang tự cập nhật mỗi 2 giây, không tốn token. Hub lỗi không làm dừng việc.
- **Góc trên trang cho biết đã nối phiên chat hay chưa.** Chưa nối (phiên đã đóng, hoặc 2 giờ không bấm gì) thì lệnh nằm chờ; gõ `/technical-team:control` trong chat để nhận.
- **Chỉ dùng được trên máy này**, không mở từ điện thoại hay phiên cloud. Địa chỉ trang có mã khóa: đừng gửi cho người khác.
- **Merge** chạy lệnh kiểm tra bạn cấu hình trước khi commit; xung đột hoặc test đỏ thì nhánh chính giữ nguyên. Không bao giờ push.
- Trang chứa tài liệu của project và mặc định chỉ bạn xem được, nên cân nhắc trước khi chia sẻ.

**Một luồng, gọi agent theo trigger** (chi tiết: run-kit § The flow):

```
intake ⟲ tới khi hợp đồng rõ ──▶ [debugger? ba? designer? architect (+ bạn OK)? pm?] ──▶ developer: test trước, code sau
   ──▶ orchestrator tự chạy build/lint/test ──▶ code-reviewer ∥ security? ∥ dba? ∥ qa?
   ──▶ [sửa một lô, round + 1]* ──▶ hook đóng story ──▶ writer? ──▶ bàn giao
```

**Intake** không đoán trước việc to hay nhỏ. Orchestrator đọc yêu cầu và code liên quan, viết nháp hợp đồng 3 dòng: làm gì, xong khi nào, không làm gì. Nó chỉ hỏi chỗ không tự tìm được mà câu trả lời làm đổi việc phải làm, mỗi lần một câu, rồi viết lại nháp. Đủ rõ thì dừng; điểm nhỏ còn lại ghi thành giả định. Hỏi tới 5 câu vẫn chưa rõ thì nó đề xuất tách việc hoặc để ba viết spec trước. Lệnh, agent và đường đi chỉ được chọn sau bước này. Hook không cho builder chạy khi hợp đồng thiếu test chấp nhận hoặc thiếu dòng "không làm gì".

**File ngoài ticket:** builder sửa file mà không ticket nào của story liệt kê (trừ test và tài liệu) thì hook ghi vào `outside` của ticket. Trước khi chạy gate, orchestrator hoặc nhận file đó khi có lý do, hoặc trả lại để bỏ thay đổi.

| Agent | Vào khi |
|---|---|
| code-reviewer | luôn |
| security / dba / qa | diff chạm auth, input, secret, thanh toán, upload / schema, migration, model / màn hình, route, API, tích hợp (code `triggersFrom`, hook thêm gate theo diff thật) |
| devops / writer | diff đổi CI, Docker, deploy / usage, API, vận hành (gợi ý trong `suggest`) |
| designer | màn hình hoặc flow UI mới |
| architect | contract hoặc module mới, đổi cấu trúc → bạn duyệt plan |
| ba | hết intake mà chưa có tiêu chí xong kiểm được, hoặc bạn chọn viết spec trước |
| pm | từ 3 ticket, hoặc sprint |
| debugger | bug chưa rõ nguyên nhân: tái hiện, tìm nguyên nhân, chỉ người sửa |

Ép tay: `+security`, `+qa`, `-qa` (không tắt được code-reviewer). Dự án đặt gate luôn chạy / không chạy / theo path trong `.team/team.json`.

**Phạm vi QA (dev-test):** qa chỉ chạy khi là gate. Bug fix → smoke đúng màn/chức năng bug nêu; feature và mỗi milestone `new` → E2E một lần. Ngoài phạm vi: qa không test, không ghi issue; crash/mất dữ liệu thấy tình cờ → một dòng `Noticed:` để bạn quyết. Test bài bản (exploratory, UX, test plan) không thuộc plugin này.

**Vòng QA-Fix:** finding = `file:dòng`, kịch bản lỗi và bằng chứng (test fail, lệnh repro, hoặc đường gọi thật khi không chạy được), tiêu đề ≤8 từ, ID `F1`, `F2`… trong `.team/stories/<KEY>.json` (ngoài story: `CART#F3`); chặn PASS khi diff gây ra hoặc làm lộ lỗi vi phạm AC, sai kết quả, mất dữ liệu, bảo mật hoặc làm yếu test *và* có bằng chứng; lỗi có từ trước không chặn. "PASS, không có finding" là kết quả tốt. Mọi blocker của một vòng sửa một lô; một bộ đếm `round` cho mọi gate do hook đếm, tối đa 3 (từ vòng 2 chỉ xem finding cũ, diff của lần sửa và cùng nguyên nhân gốc ở chỗ khác; sau mỗi lô code-reviewer xem lại, gate khác chỉ chạy lại khi lần trước FAIL); finding mở lại hai lần thì dừng hỏi bạn; mỗi vòng báo số vòng; hết 3 vòng thì hỏi bạn tiếp / dừng / chấp nhận — không bao giờ tự PASS. Check không chạy được → `PASS (not run: …)` và hỏi bạn một lần (chấp nhận / tự chạy / giữ story mở). Finding không chặn không mở vòng sửa, không tự thành issue: liệt kê một lần lúc đóng, bạn chọn cái nào thành issue; finding bị bác, hoãn hoặc không chọn được giữ lại trong story để lần review sau không báo lại. **Phản biện:** developer có thể `challenged` một finding sai (kèm bằng chứng: dòng AC/spec, lệnh + output), mỗi finding một lần; bên tìm ra concede → `rejected`, giữ ý → finding vẫn mở; hai bên viện dẫn spec khác nhau → hỏi owner của spec hoặc bạn. Mọi role khác phản biện input sai bằng `needs-input` + dòng `Challenge:`. Không gate nào ghi file report: finding nằm trong story. **Chất lượng chia ba lớp:** developer viết test chấp nhận và unit test trước; orchestrator tự chạy lại check; code-reviewer review diff; qa kiểm chứng độc lập (integration/E2E, live preview) và ra verdict. Ghi ADR: nói với orchestrator "ghi quyết định …". Không lệnh nào tự commit, push hay deploy.

Mọi pipeline chạy một đường duy nhất: session điều phối spawn từng agent (không còn Workflow tool). Luật của mỗi bước nằm trong file của agent thực hiện nó; brief chỉ mang dữ liệu của story và quyết định của bạn (nguyên văn). Lưu story thì code kiểm ticket (owner, phụ thuộc, vòng lặp, file trùng trong nhóm song song) và báo lại cho người ghi.

## Agent

<img src=".github/assets/roster.png" alt="team-orchestrator + 13 agent: mỗi agent một nhân vật, kèm tên và việc của agent">

| Agent | Việc | Ghi | Badge |
|---|---|---|---|
| `team-orchestrator` | phân loại, điều phối, ghi hợp đồng và finding — trạng thái do hook ghi | `stories/<KEY>.json` (phần kế hoạch), chuyển vào `archive/` | 🟪 🧭 |
| `team-ba` | yêu cầu → story + AC Given/When/Then | `requirements/<slug>.md`, `PRODUCT.md` | 🩵 🔍 |
| `team-designer` | flow, màn hình, mọi trạng thái, copy | `frontend-design/DESIGN.md`, `frontend-design/<slug>.md` | 🩷 🎨 |
| `team-architect` | thiết kế + kế hoạch triển khai, ADR | `system-design/<slug>.md`, `ARCHITECTURE.md`, `adr/` | 🟦 📐 |
| `team-pm` | PM / Scrum Master: chia story (epic) thành ticket, phụ thuộc, người phụ trách; sprint, rủi ro; vào khi có tín hiệu | ticket trong `stories/<KEY>.json`, sprint + rủi ro trong `backlog.json` | 🟨 📋 |
| `team-developer` | test chấp nhận viết trước, rồi code + unit test; nộp output thật | code, unit/component test | 🟩 🛠️ |
| `team-debugger` | tái hiện bug, tìm root cause, chỉ người sửa; không sửa code | handoff | 🟧 🐞 |
| `team-code-reviewer` | review diff của mọi story, có thể yêu cầu thêm gate | finding trong handoff | 🟥 👓 |
| `team-qa` | dev-test khi diff chạm flow: smoke cho bug fix, E2E một lần cho feature; PASS/FAIL; issue | integration/E2E test, issue, `test-env.md` | 🟨 🧪 |
| `team-security` | audit bảo mật khi diff chạm auth, input, secret, thanh toán | finding trong handoff | 🟥 🛡️ |
| `team-dba` | migration không downtime, chỉ DB local/test | migration, mục "Data and migrations" của `system-design/<slug>.md` | 🟦 🗄️ |
| `team-devops` | CI/CD, Docker, manifest, xác minh local | file infra | 🟩 🚢 |
| `team-writer` | README, API docs, CHANGELOG, runbook | docs sản phẩm, `.team/docs/**` | 🩵 ✍️ |
| `team-retrospector` | retro + audit chính team: theo skill `retrospect`: transcript local (`retro-miner.mjs`), `.team/`, git, định nghĩa agent; đối chiếu từng tín hiệu với file của plugin, đề xuất sửa kèm evidence; không sửa plugin | `retrospect/<YYYY-MM-DD>/` | 🟪 🔭 |

Quy tắc chung + mẫu `### Handoff` của 13 agent chuyên môn nằm ở **một chỗ**: skill `specialist-rules`, mỗi agent preload qua `skills:` trong frontmatter. Ba quy tắc được **hook** cưỡng chế (`hooks/hooks.json`, chỉ áp cho subagent `technical-team:team-*`, không chạm session của bạn hay orchestrator): specialist không được `git commit`/`git push`, báo cáo thiếu `### Handoff` (Status + Evidence) bị trả lại, và không được bàn giao khi cây làm việc còn dòng patch data tạm (marker `TEAM-TEMP-PATCH`, xem `test-process/references/data-patching.md`). Board do hook ghi: spawn developer kèm `Ticket:` → `doing`; Handoff `blocked` → `blocked`; dòng `- Verdict:` của gate → khi mọi gate PASS thì ticket `done`, issue `fixed`; diff của builder → thêm gate theo trigger. Ghi tay trạng thái, ghi `TASKS.md`/`ISSUES.md` hay ghi board bằng shell đều bị chặn. Cuối lượt, phiên đang nhận lệnh từ hub mà lệnh chờ đã tắt thì hook nhắc bật lại một lần. Lúc mở phiên, hook báo ticket treo quá 24 giờ và chỗ board lệch. Luật chung của mọi pipeline (luồng, trigger, task list, không commit/push) nằm **một chỗ**: run-kit §2.

## Màu agent

Màu lấy từ `color:` trong frontmatter của agent (nhãn agent trong Claude Code); orchestrator báo trước mỗi lần spawn bằng badge `🟨 qa — retest F2`. Claude Code chỉ có 8 màu cho 14 agent nên màu nhóm theo vai trò:

| Màu | Nhóm | Agent |
|---|---|---|
| 🟥 red | gate | code-reviewer, security |
| 🟩 green | builder | developer, devops |
| 🟦 blue | design/data | architect, dba |
| 🟨 yellow | lập kế hoạch/kiểm tra | pm, qa |
| 🩵 cyan | ngôn từ/nhu cầu | ba, writer |
| 🟪 purple | chính team | orchestrator, retrospector |
| 🟧 orange · 🩷 pink | riêng | debugger · designer |

## MCP và skill của project

Agent không khai báo allowlist `tools`, nên kế thừa mọi MCP tool (Prisma, Vercel, Jira, Figma…) và skill mà session của project có; `disallowedTools` chỉ chặn những gì vai trò không được làm.

| Agent | Chặn | Nhận MCP + skill của project |
|---|---|---|
| `team-developer` · `team-dba` · `team-devops` · `team-qa` | không | ✅ |
| `team-debugger` | `Edit`, `NotebookEdit` (chỉ chẩn đoán) | ✅ |
| `team-retrospector` | `Edit`, `NotebookEdit` (chỉ ghi report mới, không sửa plugin) | ✅ |
| `team-code-reviewer` · `team-security` · `team-writer` | `NotebookEdit` (vẫn ghi report/docs của mình) | ✅ |
| `team-ba` · `team-pm` · `team-architect` · `team-designer` | `Bash`, `NotebookEdit` | ✅ |

- Orchestrator ghi trong brief những MCP/skill bước đó cần và việc nào bên ngoài repo người dùng đã cho phép.
- Mỗi bước, orchestrator tự suy luận từ mục tiêu bước và stack để chọn skill/MCP agent cần (Figma MCP cho designer, database MCP cho dba, docs MCP cho architect/developer, issue tracker cho ba/pm, hosting/CI cho devops, browser/emulator MCP hoặc skill run/preview của project cho qa/developer/debugger…) rồi giao qua dòng `Tools:` trong brief. Agent dùng đúng tool đó; brief không ghi hoặc thiếu → tự chọn và ghi vào **Evidence**. Thiếu tool cần thiết → báo người dùng; bước kiểm tra không chạy được ghi là chưa chạy, không tính PASS.
- Đọc qua MCP thì tự do; thay đổi bên ngoài repo (deploy, migrate DB dùng chung, tạo issue, gửi tin) chỉ khi người dùng yêu cầu. Mỗi lần gọi MCP được ghi vào **Evidence** của handoff.
- `disallowedTools` chặn cả một tool, không chặn theo tham số. Muốn chặn cứng một hành động (vd `mcp__vercel__deploy_to_vercel`), thêm vào `permissions.deny` trong `.claude/settings.json` của project.
- Plugin không nạp trong cloud session (claude.ai/code); điều trên chỉ áp dụng khi chạy trên máy.

### Skill hay agent riêng của project?

| Cần | Viết | Team dùng thế nào |
|---|---|---|
| agent team biết **cách** dùng một tool trong repo (convention, lệnh, checklist) | skill: `.claude/skills/<ten>/SKILL.md` | agent nào cần thì tự gọi qua `Skill` |
| một vai trò riêng, hoặc cần `mcpServers` / `hooks` / `permissionMode` (agent của plugin không có) | agent: `.claude/agents/<ten>.md` | orchestrator tự tìm và giao bước phù hợp |

Orchestrator đọc `.claude/agents/*.md` khi bắt đầu, so `description` của từng agent với bước đang làm rồi chọn:

- **replace**: agent của project làm cả bước thay agent của team (vd `prisma-expert` thay `team-dba` cho migration).
- **consult**: agent của project góp ý trước (`Write: none`), orchestrator chuyển nguyên văn vào brief của agent team.

Gate không đổi: code của agent project vẫn qua code-reviewer, qa, security. Orchestrator báo bạn đã chọn agent nào; nói "không dùng X" là orchestrator bỏ X cho story đó. Viết `description` rõ lĩnh vực (vd "Prisma schema và migration của repo này") để orchestrator chọn đúng.

## Workspace `.team/`

```
.team/
├── stories/<KEY>.json          một story: trạng thái chạy (bước, việc tiếp, round, gate, finding), tickets[], issues[]; session điều phối + pm (ticket) + qa (issue); trạng thái do hook ghi
├── backlog.json                nextIssue, sprint, issue chưa thuộc story (bug lọt, rủi ro)
├── team.json                   gate của dự án: luôn chạy / không chạy / theo path (tùy chọn)
├── TASKS.md                    view sinh tự động: Running (điểm resume), ticket từng story, tiến độ sprint (done/tổng); ghi tay bị chặn
├── ISSUES.md                   view sinh tự động: mọi issue, xếp theo priority; ghi tay bị chặn
├── test-env.md                 qa: cách vào nhanh trạng thái test — tài khoản (không mật khẩu), file session đã gitignore, deep link, lệnh seed
├── retrospect/<YYYY-MM-DD>/    retrospector (`retrospect`): `retrospect.md` (≤ 600 từ, ngôn ngữ của bạn), `changes.md` (diff), `drafts/<agents|skills|commands>/` (file đầy đủ), `evidence/` (digest, gitignore), `drafts/`
├── PRODUCT.md                  ba: sự thật hiện hành của sản phẩm
├── ARCHITECTURE.md             architect: tổng quan, trần ~200 dòng, trỏ sang ADR
├── requirements/<slug>.md      ba
├── system-design/<slug>.md     architect: thiết kế + kế hoạch triển khai
├── frontend-design/DESIGN.md   designer: design system
├── frontend-design/<slug>.md   designer
├── adr/NNNN-<quyet-dinh>.md    architect; số NNNN do orchestrator cấp trong brief
├── docs/**                     writer
└── archive/                    `<slug>/` spec của story đã đóng · `<sprint>.jsonl` ticket/issue đóng trong sprint
```

Mỗi file (trừ `docs/**`) được viết theo template trong `plugins/team/templates/`:

```
templates/
├── core/          PRODUCT.md · ARCHITECTURE.md · RETROSPECT.md · test-env.md
├── requirements/  requirements.md
├── design/        system-design.md · DESIGN.md · frontend-design.md
└── adr/           adr.md
```

 Agent đọc template trước rồi điền, không tự đặt cấu trúc. Spec chỉ ghi sự thật hiện hành: đổi gì thì viết lại mục đó, quyết định ghi một dòng dưới `## Decision log`. Finding nằm trong story, không có file report. Story xong (hook đóng khi mọi gate PASS), orchestrator chuyển spec của story vào `archive/<slug>/`; `standup close` gom ticket/issue đã đóng vào `archive/<sprint>.jsonl` rồi xóa. Spec vượt ngân sách (`team-state.mjs words`) thì owner viết lại theo sự thật hiện hành.

**ID dễ đọc:** mỗi story có một *key* ngắn lấy từ slug (`cart-checkout` → `CART`), là tên file `stories/<KEY>.json`. Người đọc thấy story qua **nhãn** `[AREA] KEY` kèm tiêu đề trong `TASKS.md` và báo cáo; `area` mặc định là chữ đầu của slug, đặt riêng khi slug không bắt đầu bằng module. Key không bao giờ thêm số (`CART2`): trùng thì lấy thêm chữ của slug (`cart-charges` → `CARTCH`), hết cách thì hỏi bạn. ID gắn key: `CART-T1` ticket · `CART-AC1` acceptance criterion · `CART-E1` edge case · `CART-M1` milestone; finding là `F1` trong story (`CART#F1` khi nhắc từ nơi khác); issue `I3` toàn dự án. `BR-1`, `G-1` là quy tắc/mục tiêu của cả sản phẩm (`PRODUCT.md`), không cần key. Báo cáo gửi bạn luôn kèm tiêu đề ngắn bên cạnh ID, ví dụ `CART#F3 (lưu form lỗi lần 2)`.

Workspace của bản ≤0.43 (`items/`, `STATE.md`): `node <plugin>/tools/team-state.mjs migrate .team` (chạy thử), rồi thêm `--write`; lúc mở phiên hook sẽ nhắc.

Nên commit `.team/` nếu muốn cả team dùng chung.

## Phát triển plugin

Test và validate nằm ngoài plugin, ở `tests/` của repo (Node ≥ 21):

| Việc | Lệnh |
|---|---|
| Test (gồm cả validate nếu có `claude` CLI) | `npm test` |
| Chỉ validate | `npm run validate` |
| Chạy thử bản đang sửa | `claude --plugin-dir plugins/team`, sửa xong gõ `/reload-plugins` |

| Test | Kiểm |
|---|---|
| `tests/team-state.test.mjs` | schema story/backlog, luật ghi (`checkWrite`: trạng thái là của hook), sự kiện spawn/Handoff/verdict, view `TASKS.md`/`ISSUES.md`, `from-issue`, `close-sprint`, `report`, drift, `migrate` từ ≤0.43 |
| `tests/hooks.test.mjs` | chặn commit/push của specialist, Handoff bắt buộc, không còn patch data tạm, chặn ghi tay view và trạng thái (Write/Edit và shell), spawn → `doing`, Handoff/verdict → `blocked`/`done` |
| `tests/retrospect.test.mjs` | `skills/retrospect/scripts/retro-miner.mjs` trên transcript giả: lọc phiên plugin/probe, cửa sổ ngày, usage, work inventory, correction, health (Status/Next, StructuredOutput), guard, evidence ref đúng dòng, `--show`, che secret |
| `tests/triage-board.test.mjs` | `skills/triage-board/scripts/triage-board.mjs`: gom batch theo file/khu vực/phụ thuộc, vòng đời batch trên git thật (worktree, collect, merge), sửa từ trang, dữ liệu nhúng an toàn |
| `tests/control.test.mjs` | `skills/control-center/scripts/control.mjs` trên git thật: giao batch và story, lệnh gửi trùng, duyệt, kết quả và phát hiện, merge có kiểm tra, chạy fix một issue, chuyển trạng thái, server trên máy và lệnh chờ của phiên chat |
| `tests/structure.test.mjs` | khung section của từng loại file: agent, command, skill, reference (CLAUDE.md § Document format) |
| `tests/contract.test.mjs` | tên lệnh, agent, đường dẫn `.team/` công khai (`tests/contract.json`) |
| `tests/commands.test.mjs` | bộ lệnh/agent/skill, file được nhắc tới tồn tại, layout `.team/`, README, manifest, `claude plugin validate --strict` |

Thêm, đổi tên hoặc xóa command/agent/skill/template → cập nhật bảng ở trên và danh sách trong `tests/commands.test.mjs`.

```
technical-team/
├── .claude-plugin/marketplace.json
├── package.json         npm test · npm run validate
├── CHANGELOG.md
├── tests/               test + validate cho plugin
├── LICENSE
├── README.md
└── plugins/team/        plugin technical-team
    ├── .claude-plugin/plugin.json
    ├── agents/          team-orchestrator + 13 agent
    ├── commands/        run + triage + standup + retrospect + control + 7 pipeline
    ├── hooks/           guard.mjs: commit/push, Handoff, chặn ghi tay board, trạng thái theo sự kiện (spawn, Handoff, verdict)
    ├── tools/           team-state.mjs (schema story/backlog, state machine, view, report, drift, close-sprint, migrate) — dùng chung (hook, orchestrator, tests)
    ├── templates/       core · requirements · design · adr
    └── skills/          run-kit · specialist-rules · plan · test-process · retrospect · triage-board · control-center
```

## Liên kết và giấy phép

| | |
|---|---|
| Repo | https://github.com/Tuan-Quyen/technical-teams |
| Trang | https://github.com/Tuan-Quyen/technical-teams#readme |
| Giấy phép | [MIT](LICENSE) |
