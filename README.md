# technical-team

<img src=".github/assets/hero.png" alt="technical-team: Plugin Claude Code gồm một team kỹ thuật gọn nhẹ, với nhân vật team-developer, team-orchestrator và team-qa" width="100%">

Plugin Claude Code gồm một team kỹ thuật gọn nhẹ:

- **Orchestrator (`team-orchestrator`)**: điều phối — phân loại yêu cầu, chọn pipeline, spawn agent tuần tự hoặc song song, giữ trạng thái chạy của từng story trong `.team/stories/<KEY>.json` để làm tiếp được khi session bị limit hoặc mở session mới. Trạng thái ticket/issue do hook ghi theo sự kiện, không agent nào ghi tay.
- **13 agent chuyên môn**: mỗi agent một vai trò, prompt ngắn, ghi đúng file của mình theo template.
- **12 lệnh**: `run` (giao cho orchestrator tự phân loại) + `triage` (xếp hạng issue, gom batch chạy song song) + `standup` (báo cáo tiến độ sprint) + `retrospect` (nhìn lại các phiên đã chạy, đề xuất sửa team) + `control` (hub của project: xem mọi việc, chuyển trạng thái, chạy batch và fix) + 7 pipeline. `run`, `feature`, `new` là pipeline **cha**; `fix`, `review`, `test`, `infra`, `release`, `standup` là **khối**: chạy riêng được, và được pipeline cha ghép vào làm một bước (`review` (as a step: gate), `fix` (as a step: findings)…).
- **Màu phân loại agent**: mỗi agent có một `color:` trong frontmatter (nhãn trong UI + badge khi orchestrator spawn).
- **3 template** trong `plugins/team/templates/core/`, cho ba file viết tay của project: `STORY.md`, `ARCHITECTURE.md`, `DESIGN.md`.
- **Duyệt kế hoạch một lần trước khi code**: spec, stack, thiết kế và ticket nằm chung một lần duyệt; giao diện mới thì chọn thêm từ 3 mẫu bấm thử được. Không ghi gì khi bạn chưa xem (mục [Dừng chờ bạn duyệt](#dừng-chờ-bạn-duyệt)).
- **`run-kit`**: tài liệu tra cứu khi chạy team — roster, các lệnh pipeline, cách viết brief, workspace `.team/`, handoff. Orchestrator nạp khi cần; không tự spawn ai.
- **5 skill** nạp khi cần: `plan` (thiết kế + ticket + lập sprint: ai tham gia bước nào, xếp theo priority, vừa mục tiêu sprint), `test-process` (dev-test của qa: phạm vi từng mode, dựng và dùng lại trạng thái test), `retrospect` (playbook audit team: nguồn, ngưỡng tín hiệu, luật evidence, report, tự phản biện; kèm script `retro_miner.py` đọc transcript), `triage-board` (gom issue thành batch, dựng trang báo cáo bằng script `triage_board.py`, chạy mỗi batch một session), `control-center` (trang điều khiển và Main Session; mọi lệnh do script `control.py` chạy, kiểm chứng rồi ghi nhật ký; `hub.py` là server trên máy).

<img src=".github/assets/pipeline.png" alt="/technical-team:fix, sửa bug: intake chốt hợp đồng là regression test theo triệu chứng; debugger tìm nguyên nhân (bỏ qua khi nguyên nhân đã rõ; không có bug thì bạn đóng story); developer viết test fail trước rồi sửa; orchestrator tự chạy build, lint, test; code-reviewer song song với các gate mà diff gọi (security, dba, qa smoke); FAIL thì sửa một lô, tối đa 3 vòng; mọi gate PASS thì hook đóng story. Mọi bước dừng lại chờ bạn trước khi ghi.">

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

Hook và script của plugin chạy bằng `python3` (≥ 3.9, không cần cài thư viện). Máy phải gọi được lệnh `python3`; trên Windows lệnh này có thể thiếu, khi đó hook không chạy.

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
| `/technical-team:test` | bổ sung vừa đủ và chạy test cho AC của story (không exploratory) |
| `/technical-team:infra` | Docker, deploy, hạ tầng; CI/CD chỉ khi bạn yêu cầu |
| `/technical-team:release` | kiểm tra sẵn sàng phát hành, GO/NO-GO; issue mở blocker/critical/P1 → NO-GO trừ khi bạn chấp nhận; release notes có Known issues |
| `/technical-team:new` | project mới từ ý tưởng/PRD |
| `/technical-team:triage` | xếp hạng issue (nhận thêm file/list rời), gộp trùng, bạn chọn cái để fix. `/run` tự dùng khi bạn đưa nhiều bug/issue một lúc. Sau đó script gom issue thành batch chạy song song và dựng trang báo cáo; `run B1 B3` hoặc `run all` chạy mỗi batch trong một session + worktree riêng, `merged B1` mở khóa batch phụ thuộc (mục [Triage theo batch](#triage-theo-batch)) |
| `/technical-team:control` | hub của project: xem toàn bộ công việc, chuyển trạng thái, chạy batch hoặc chạy fix từng issue, merge; `status` / `log` trả lời ngay trong chat |
| `/technical-team:retrospect` | nhìn lại 7–30 ngày (mặc định 14) các phiên Claude Code dùng **phiên bản plugin hiện tại** (bản cũ bị bỏ qua): `team-retrospector` đọc transcript local, đối chiếu với file của plugin, so metric với lần retro trước (Δ theo version) rồi đề xuất thêm/bớt/sửa agent, skill, command, hook, tool kèm evidence; bạn chọn cái để áp dụng. Report ngắn (≤ 600 từ, paste được vào prompt) trả lời ngay trong chat, không tạo file: đề xuất new / update / delete chia theo Agents · Skills · Commands, mỗi đề xuất có Why · Improves which part · Workflow · Committed improvement (metric hiện tại → mục tiêu); chỉ đề xuất bạn chọn mới có draft (`drafts/`) và diff (`changes.md`); không sửa plugin |
| `/technical-team:standup` | báo cáo do code sinh (`team_state.py report`): xong / đang làm / bị chặn / treo, tiến độ sprint (ticket xong / tổng); pm chỉ vào khi có tín hiệu. `close` = đóng sprint (pm review → lưu việc đã xong vào archive), `plan [<tuần>] [<mục tiêu/epic>]` = lập sprint theo skill `plan` (ba → architect → pm) và chỉ mở khi bạn OK |

<img src=".github/assets/pipeline-feature.png" alt="/technical-team:feature, một luồng: intake hỏi tới khi hợp đồng rõ; ba, architect, designer, pm lần lượt, chỉ khi trigger gọi; developer viết test trước rồi code; orchestrator tự chạy check; code-reviewer song song với security, dba, qa khi diff chạm tới; FAIL thì sửa một lô, tối đa 3 vòng; hook đóng story; writer khi đổi usage hoặc API; rồi bàn giao. Duyệt kế hoạch một lần trước khi code.">

<img src=".github/assets/pipeline-review-release.png" alt="/technical-team:review: code-reviewer chạy song song với security, thêm dba khi diff có migration; không sửa code. /technical-team:release: qa, security, devops chạy song song, thêm dba khi có migration; sau đó writer viết release notes, rồi ra quyết định GO hoặc NO-GO.">

<img src=".github/assets/pipeline-new.png" alt="/technical-team:new, project mới từ ý tưởng hoặc PRD: ba, rồi architect, rồi designer (khi có giao diện), rồi pm. Mỗi milestone chạy một luồng như feature: hợp đồng; ba, architect, designer theo trigger; developer; review song song với test (khi diff gọi); có lỗi thì sửa và quay lại developer. Cuối cùng chạy infra và release. Duyệt kế hoạch một lần trước khi code.">

<img src=".github/assets/pipeline-triage.png" alt="/technical-team:triage, xếp hạng issue rồi chạy theo batch: qa đánh giá mức độ nghiêm trọng, ba và architect (thêm security) chỉ tư vấn cho issue P1 hoặc chạm auth, thanh toán; pm đặt độ ưu tiên; script gom issue thành batch và dựng trang báo cáo Kanban; bạn chọn batch để chạy; các batch chạy song song, mỗi batch một session và worktree riêng; merge theo lời bạn, rồi batch phụ thuộc mở khóa.">

`→` là tuần tự, `∥` là song song.

### Triage theo batch

`/technical-team:triage` xếp hạng xong thì **script** (`triage_board.py`, không phải agent) làm phần còn lại:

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
| Tổng quan | số việc cần bạn, batch đang chạy, issue đạt, feature đang làm; story đang làm kèm bước hiện tại, số task đã xong và lúc cập nhật; biểu đồ ticket theo trạng thái, issue đạt theo báo cáo, tiến độ từng batch |
| Việc cần bạn | câu hỏi, batch lỗi hoặc kẹt, chờ merge, phát hiện mới, xếp theo mức gấp. Câu hỏi ghi rõ phải trả lời ở phiên nào (phiên đang chạy batch hay Main Session); bấm một lựa chọn để chép |
| Công việc | batch và ticket (issue hoặc task) trên cùng một trang, xem dạng board hoặc danh sách; chạy batch, chạy riêng một ticket, **Làm feature**, chạy lại phần lỗi, merge; kéo thẻ để chạy hoặc merge |
| Feature | story theo bốn bước: phạm vi, code, kiểm tra, xong |
| Dòng thời gian | batch nào chạy lúc nào, điểm bất thường (trượt nhiều lần, chờ trả lời lâu, hai bên cùng sửa một file), mọi lệnh kèm kết quả thật (`.team/control/events.jsonl`) |
| Tài liệu | đọc file story, ARCHITECTURE, DESIGN, `docs/` |

Bấm vào bất kỳ mục nào để mở hồ sơ bên phải: việc gì xảy ra nếu merge hoặc chạy riêng, gate, finding, file, trạng thái.

- **Chạy batch:** prompt do script viết sẵn, Main Session mở session cho batch (app có thể hỏi bạn bấm Start) rồi đưa kết quả về trang. Trang chỉ báo "đang chạy" khi session đã mở thật.
- **Tự nối:** `run`, `feature`, `fix`, `infra`, `new`, `triage` mở hub và nối với nó lúc bắt đầu. Trang tự cập nhật mỗi 2 giây, không tốn token. Hub lỗi không làm dừng việc.
- **Góc trên trang cho biết đã nối phiên chat hay chưa.** Chưa nối (phiên đã đóng, hoặc 2 giờ không bấm gì) thì lệnh nằm chờ; gõ `/technical-team:control` trong chat để nhận.
- **Chỉ dùng được trên máy này**, không mở từ điện thoại hay phiên cloud. Địa chỉ trang có mã khóa: đừng gửi cho người khác.
- **Merge** chạy lệnh kiểm tra bạn cấu hình trước khi commit; xung đột hoặc test đỏ thì nhánh chính giữ nguyên. Không bao giờ push.
- Trang chứa tài liệu của project và mặc định chỉ bạn xem được, nên cân nhắc trước khi chia sẻ.

**Một luồng, gọi agent theo trigger** (chi tiết: run-kit § The flow):

```
intake ⟲ tới khi hợp đồng rõ ──▶ [debugger? ba? architect? designer? pm?] ──▶ developer: test trước, code sau
   ──▶ orchestrator tự chạy build/lint/test ──▶ code-reviewer ∥ security? ∥ dba? ∥ qa?
   ──▶ [sửa một lô, round + 1]* ──▶ hook đóng story ──▶ writer? ──▶ bàn giao
```

**Intake** không đoán trước việc to hay nhỏ. Orchestrator đọc yêu cầu và code liên quan, viết nháp hợp đồng 3 dòng: làm gì, xong khi nào, không làm gì. Nó chỉ hỏi chỗ không tự tìm được mà câu trả lời làm đổi việc phải làm, mỗi lần một câu, rồi viết lại nháp. Đủ rõ thì dừng; điểm nhỏ còn lại ghi thành giả định. Hỏi tới 5 câu vẫn chưa rõ thì nó đề xuất tách việc hoặc để ba viết spec trước. Lệnh, agent và đường đi chỉ được chọn sau bước này. Hook không cho builder chạy khi hợp đồng thiếu test chấp nhận hoặc thiếu dòng "không làm gì".

**File ngoài ticket:** builder sửa file mà không ticket nào của story liệt kê (trừ test và tài liệu) thì hook ghi vào `outside` của ticket. Trước khi chạy gate, orchestrator hoặc nhận file đó khi có lý do, hoặc trả lại để bỏ thay đổi.

**AC sót:** khi lưu story hoặc spec, hook báo AC nào của spec chưa nằm trong ticket nào. Chỉ là cảnh báo.

**Test vừa đủ** (luật nằm ở `specialist-rules`): unit test cho logic chính và chỗ dễ sai, một E2E cho luồng chính của tính năng lớn, một test tái hiện cho mỗi bug. Một test phủ được nhiều AC. Đo hiệu năng, chạy lặp để tìm test chập chờn, thử trên từng hệ điều hành: chỉ khi bạn yêu cầu.

**Story đã build mà chưa đóng:** sau `git merge`, `git pull`, `gh pr merge` và trong báo cáo `standup`, hook liệt kê các story này kèm lý do.

| Agent | Vào khi |
|---|---|
| code-reviewer | luôn |
| security / dba / qa | diff chạm auth, input, secret, thanh toán, upload / schema, migration, model / màn hình, route, API, tích hợp (code `triggers_from`, hook thêm gate theo diff thật) |
| devops / writer | diff đổi CI, Docker, deploy / usage, API, vận hành (gợi ý trong `suggest`) |
| designer | màn hình hoặc flow UI mới |
| architect | contract hoặc module mới, đổi dữ liệu, đổi cấu trúc |
| ba | story cần file: có architect hoặc designer, từ 2 ticket, chưa có tiêu chí xong kiểm được, hoặc bạn muốn có spec |
| pm | từ 3 ticket, hoặc sprint |
| debugger | bug chưa rõ nguyên nhân: tái hiện, tìm nguyên nhân, chỉ người sửa |

Ép tay: `+security`, `+qa`, `-qa` (không tắt được code-reviewer). Dự án đặt gate luôn chạy / không chạy / theo path trong `.team/team.json`.

**Phạm vi QA (dev-test):** qa chỉ chạy khi là gate. Bug fix → smoke đúng màn/chức năng bug nêu; feature và mỗi milestone `new` → E2E một lần. Thay đổi nhỏ không ảnh hưởng chỗ khác (chữ hiển thị, vài giá trị giao diện), kể cả khi sửa sau qa FAIL → không chạy qa: code-reviewer xác nhận, qa ghi PASS kèm lý do trong story, không hỏi bạn; có lẫn logic thì qa chỉ smoke phần logic, còn nghi ngờ hoặc có `+qa` thì qa vẫn chạy. Ngoài phạm vi: qa không test, không ghi issue; crash/mất dữ liệu thấy tình cờ → một dòng `Noticed:` để bạn quyết. Test bài bản (exploratory, UX, test plan) không thuộc plugin này.

**Vòng QA-Fix:** finding = `file:dòng`, kịch bản lỗi và bằng chứng (test fail, lệnh repro, hoặc đường gọi thật khi không chạy được), tiêu đề ≤8 từ, ID `F1`, `F2`… trong `.team/stories/<KEY>.json` (ngoài story: `CART#F3`); chặn PASS khi diff gây ra hoặc làm lộ lỗi vi phạm AC, sai kết quả, mất dữ liệu, bảo mật hoặc làm yếu test *và* có bằng chứng; lỗi có từ trước không chặn. "PASS, không có finding" là kết quả tốt. Mọi blocker của một vòng sửa một lô; một bộ đếm `round` cho mọi gate do hook đếm, tối đa 3 (từ vòng 2 chỉ xem finding cũ, diff của lần sửa và cùng nguyên nhân gốc ở chỗ khác; sau mỗi lô code-reviewer xem lại, gate khác chỉ chạy lại khi lần trước FAIL); finding mở lại hai lần thì dừng hỏi bạn; mỗi vòng báo số vòng; hết 3 vòng thì hỏi bạn tiếp / dừng / chấp nhận — không bao giờ tự PASS. Check không chạy được → `PASS (not run: …)`: hook lưu `NOT-RUN` kèm mục chưa chạy thay cho FAIL cũ, story chưa đóng, và nhắc session hỏi bạn một lần (chấp nhận / chạy nốt / giữ story mở). Finding không chặn không mở vòng sửa, không tự thành issue: liệt kê một lần lúc đóng, bạn chọn cái nào thành issue; finding bị bác, hoãn hoặc không chọn được giữ lại trong story để lần review sau không báo lại. **Phản biện:** developer có thể `challenged` một finding sai (kèm bằng chứng: dòng AC/spec, lệnh + output), mỗi finding một lần; bên tìm ra concede → `rejected`, giữ ý → finding vẫn mở; hai bên viện dẫn spec khác nhau → hỏi owner của spec hoặc bạn. Mọi role khác phản biện input sai bằng `needs-input` + dòng `Challenge:`. Không gate nào ghi file report: finding nằm trong story. **Chất lượng chia ba lớp:** developer viết test chấp nhận và unit test trước; orchestrator tự chạy lại check; code-reviewer review diff; qa kiểm chứng độc lập (integration/E2E, live preview) và ra verdict. Ghi quyết định kiến trúc: nói với orchestrator "ghi quyết định …", architect thêm một dòng vào `ARCHITECTURE.md`. Không lệnh nào tự commit, push hay deploy.

Mọi pipeline chạy một đường duy nhất: session điều phối spawn từng agent (không còn Workflow tool). Luật của mỗi bước nằm trong file của agent thực hiện nó; brief chỉ mang dữ liệu của story và quyết định của bạn (nguyên văn). Lưu story thì code kiểm ticket (owner, phụ thuộc, vòng lặp, file trùng trong nhóm song song) và báo lại cho người ghi.

### Dừng chờ bạn duyệt

```
agent đọc code ──▶ hỏi chỗ còn thiếu, từng câu ──▶ đưa bản nháp ──▶ DỪNG ──▶ bạn: "ok" ──▶ ghi file
                                                              └─ bạn sửa ──▶ bản nháp mới
```

- **Trước khi code: một lần duyệt** cho cả spec, stack, thiết kế, ticket, file và test. ba, architect, designer, pm chuyển bản nháp cho nhau; chỗ nào có khuyến nghị đủ tốt thì ghi thành giả định, không hỏi. Hỏi riêng: việc không hoàn tác được, đổi mục tiêu, chọn giao diện.
- **`fix`:** mọi bước dừng lại chờ bạn trước khi ghi.
- **Một lần "ok" chỉ áp cho những gì vừa đưa ra.** Mỗi vòng sửa lỗi hỏi lại. Cần thêm file khác thì hỏi lại. Một batch nhiều issue: một danh sách chung, một lần "ok".
- **Code giữ luật này:** hook chặn việc gọi builder, và chặn specialist ghi file, khi trong lời giao việc chưa có dòng `Proceed: <lời của bạn>`. Lệnh shell của specialist thì hook không chặn được.
- **Không cần hỏi:** board, `TASKS.md`, `ISSUES.md` và dữ liệu do script sinh, trang mẫu giao diện.
- **Giao diện mới:** designer hỏi bạn quen sản phẩm cùng loại nào, rồi dựng một trang HTML trên máy bạn với 3 mẫu bấm thử được (hover, nhấn, nhập sai, sáng/tối). Bạn chọn, trộn, hoặc bỏ hết để làm 3 cái khác. Chọn xong trang được cất vào `archive/`. Hook không cho code UI khi bạn chưa chọn; bạn nói bỏ qua thì ghi vào `decisions` và đi tiếp.

## Agent

<img src=".github/assets/roster.png" alt="team-orchestrator + 13 agent: mỗi agent một nhân vật, kèm tên và việc của agent">

| Agent | Việc | Ghi | Badge |
|---|---|---|---|
| `team-orchestrator` | phân loại, điều phối, ghi hợp đồng và finding — trạng thái do hook ghi | `stories/<KEY>.json` (phần kế hoạch) | 🟪 🧭 |
| `team-ba` | spec của story: mục đích, mục tiêu, tiêu chí nghiệm thu, ngoài phạm vi, rủi ro | mục Spec của `work/<KEY>.md` | 🩵 🔍 |
| `team-designer` | phong cách sản phẩm (bạn chọn từ 3 mẫu bấm thử được); flow, layout, mọi trạng thái của story | `DESIGN.md`, mục Screens của `work/<KEY>.md` | 🩷 🎨 |
| `team-architect` | tech stack, cây thư mục, kiến trúc (MVC, MVVM, BLoC…), quy ước; thiết kế kỹ thuật của story, đề xuất ticket | `ARCHITECTURE.md`, mục Design của `work/<KEY>.md` | 🟦 📐 |
| `team-pm` | PM / Scrum Master: chia story (epic) thành ticket, phụ thuộc, người phụ trách; sprint, rủi ro; vào khi có tín hiệu | ticket trong `stories/<KEY>.json`, sprint + rủi ro trong `backlog.json` | 🟨 📋 |
| `team-developer` | test chấp nhận viết trước, rồi code + unit test; nộp output thật | code, unit/component test | 🟩 🛠️ |
| `team-debugger` | tái hiện bug, tìm root cause, chỉ người sửa; không sửa code | handoff | 🟧 🐞 |
| `team-code-reviewer` | review diff của mọi story, có thể yêu cầu thêm gate | finding trong handoff | 🟥 👓 |
| `team-qa` | dev-test khi diff chạm flow: smoke cho bug fix, E2E một lần cho feature; PASS/FAIL; issue | integration/E2E test, issue | 🟨 🧪 |
| `team-security` | audit bảo mật khi diff chạm auth, input, secret, thanh toán | finding trong handoff | 🟥 🛡️ |
| `team-dba` | migration không downtime, chỉ DB local/test; tư vấn phần dữ liệu của thiết kế | migration | 🟦 🗄️ |
| `team-devops` | CI/CD, Docker, manifest, xác minh local | file infra | 🟩 🚢 |
| `team-writer` | README, API docs, CHANGELOG, runbook | docs sản phẩm, `docs/**` của project | 🩵 ✍️ |
| `team-retrospector` | retro + audit chính team: theo skill `retrospect`: transcript local (`retro_miner.py`), `.team/`, git, định nghĩa agent; đối chiếu từng tín hiệu với file của plugin, đề xuất sửa kèm evidence, ngay trong chat; không sửa plugin | `retrospect/<YYYY-MM-DD>/`: số liệu, draft của đề xuất bạn chọn | 🟪 🔭 |

Quy tắc chung + mẫu `### Handoff` của 13 agent chuyên môn nằm ở **một chỗ**: skill `specialist-rules`, mỗi agent preload qua `skills:` trong frontmatter. Bốn quy tắc được **hook** cưỡng chế (`hooks/hooks.json`, chỉ áp cho subagent `technical-team:team-*`, không chạm session của bạn hay orchestrator): specialist không được `git commit`/`git push`, báo cáo thiếu `### Handoff` (Status + Evidence) bị trả lại, và không được bàn giao khi cây làm việc còn dòng patch data tạm (marker `TEAM-TEMP-PATCH`, xem `test-process/references/data-patching.md`), và không ghi file khi bạn chưa duyệt (dòng `Proceed:`). Board do hook ghi: spawn developer kèm `Ticket:` → `doing`; Handoff `blocked` → `blocked`; dòng `- Verdict:` của gate → khi mọi gate PASS thì ticket `done`, issue `fixed`; diff của builder → thêm gate theo trigger. Ghi tay trạng thái, ghi `TASKS.md`/`ISSUES.md` hay ghi board bằng shell đều bị chặn. Cuối lượt, phiên đang nhận lệnh từ hub mà lệnh chờ đã tắt thì hook nhắc bật lại một lần; story chỉ còn vướng check chưa chạy thì hook nhắc hỏi bạn một lần. Lúc mở phiên, hook báo ticket treo quá 24 giờ và chỗ board lệch. Luật chung của mọi pipeline (luồng, trigger, task list, không commit/push) nằm **một chỗ**: run-kit §2.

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
├── work/<KEY>.md               một story: Spec (ba) · Design (architect) · Screens (designer) · Decisions; việc nhỏ thì không có
├── ARCHITECTURE.md             architect: tech stack, cây thư mục, kiến trúc, quy ước, lệnh, quyết định (≤120 dòng)
├── DESIGN.md                   designer, chỉ khi có giao diện: phong cách, thành phần, layout, hiệu ứng, câu chữ, quyết định
├── retrospect/<YYYY-MM-DD>/    `retrospect`: `evidence/` (số liệu, gitignore); `drafts/`, `changes.md` cho đề xuất bạn chọn
└── archive/                    `<KEY>.md` spec còn đúng của story đã xong · `dropped/` story bị hủy · `<sprint>.jsonl` ticket/issue đóng trong sprint
```

Chỉ ba loại file viết tay: `work/<KEY>.md`, `ARCHITECTURE.md`, `DESIGN.md`. Template:

```
templates/
└── core/   STORY.md · ARCHITECTURE.md · DESIGN.md
```

- **Gọi agent khi cần chuyên môn, không phải vì file thuộc về agent đó:** việc nhỏ đã rõ (sửa một AC, một câu chữ, thêm một thư mục vào `ARCHITECTURE.md`, vài dòng README) thì orchestrator tự ghi sau khi bạn duyệt; có câu hỏi hay lựa chọn mới thì gọi ba, architect, designer.
- **Đủ mục, đúng thứ tự**; không có gì để ghi thì ghi `none`; không có mục "câu hỏi còn mở", vì phải hỏi xong mới ghi. Phần chi tiết (contract, SQL, cây thư mục, flow, layout, lệnh) nằm trong khối code.
- **Một sự thật ở một chỗ:** tiêu chí nghiệm thu chỉ nằm trong Spec, ticket nhắc số (`AC1`). Đổi giữa chừng: bạn xem AC thêm, sửa, bỏ rồi duyệt; phần Design hoặc Screens bị ảnh hưởng ghi `recheck`, và hook chặn code tiếp cho tới khi xem lại xong.
- **Feature mới thay feature cũ:** spec mới ghi `### Replaces` (`- LOGIN AC3: …` hoặc `- LOGIN all: …`). Story mới xong thì hook xóa các AC đó khỏi spec cũ, hết AC thì xóa file; vì vậy `archive/` là những gì sản phẩm đang làm. Không commit `.team/` thì phần đã xóa không lấy lại được.
- **Code dọn, không dựa vào trí nhớ của agent:** story xong thì hook chuyển file vào `archive/`; sau mỗi lần ghi hook báo mục thiếu, mục thừa, mục trống, quá dài, và đường dẫn không còn tồn tại; thư mục mới chưa có trong `ARCHITECTURE.md` được báo trước khi review; `retrospect` chỉ giữ số liệu lần gần nhất. Xem lại lúc nào cũng được: `team_state.py docs`.
- `standup close` gom ticket/issue đã đóng vào `archive/<sprint>.jsonl` rồi xóa khỏi board.

**ID dễ đọc:** mỗi story có một *key* ngắn lấy từ slug (`cart-checkout` → `CART`), là tên file `stories/<KEY>.json`. Người đọc thấy story qua **nhãn** `[AREA] KEY` kèm tiêu đề trong `TASKS.md` và báo cáo; `area` mặc định là chữ đầu của slug, đặt riêng khi slug không bắt đầu bằng module. Key không bao giờ thêm số (`CART2`): trùng thì lấy thêm chữ của slug (`cart-charges` → `CARTCH`), hết cách thì hỏi bạn. ID gắn key: `CART-T1` ticket · `AC1` tiêu chí nghiệm thu trong file story (`CART-AC1` khi nhắc từ nơi khác) · `CART-M1` milestone; finding là `F1` trong story (`CART#F1` khi nhắc từ nơi khác); issue `I3` toàn dự án. Báo cáo gửi bạn luôn kèm tiêu đề ngắn bên cạnh ID, ví dụ `CART#F3 (lưu form lỗi lần 2)`.

Workspace của bản ≤0.43 (`items/`, `STATE.md`): `python3 <plugin>/tools/team_state.py migrate .team` (chạy thử), rồi thêm `--write`; lúc mở phiên hook sẽ nhắc.

Nên commit `.team/` nếu muốn cả team dùng chung.

## Phát triển plugin

Test và validate nằm ngoài plugin, ở `tests/` của repo (Python ≥ 3.9, không cần cài gì thêm):

| Việc | Lệnh |
|---|---|
| Test (gồm cả validate nếu có `claude` CLI) | `python3 -m unittest discover -s tests` |
| Chỉ validate | `claude plugin validate plugins/team --strict && claude plugin validate .claude-plugin/marketplace.json --strict` |
| Chạy thử bản đang sửa | `claude --plugin-dir plugins/team`, sửa xong gõ `/reload-plugins` |

| Test | Kiểm |
|---|---|
| `tests/test_team_state.py` | schema story/backlog, luật ghi (`check_write`: trạng thái là của hook), sự kiện spawn/Handoff/verdict, view `TASKS.md`/`ISSUES.md`, `from-issue`, `close-sprint`, `report`, drift, kiểm ba file viết tay, cất file của story đã xong, `migrate` từ ≤0.43 |
| `tests/test_hooks.py` | chặn commit/push của specialist, Handoff bắt buộc, không còn patch data tạm, chưa có dòng `Proceed:` thì không build và không ghi, chặn ghi tay view và trạng thái (Write/Edit và shell), spawn → `doing`, Handoff/verdict → `blocked`/`done`, check chưa chạy → hỏi một lần, UI mới phải có mẫu đã chọn, story chưa đóng sau khi merge |
| `tests/test_retrospect.py` | `skills/retrospect/scripts/retro_miner.py` trên transcript giả: lọc phiên plugin/probe, cửa sổ ngày, usage, work inventory, correction, health (Status/Next, StructuredOutput), guard, evidence ref đúng dòng, `--show`, che secret |
| `tests/test_triage_board.py` | `skills/triage-board/scripts/triage_board.py`: gom batch theo file/khu vực/phụ thuộc, vòng đời batch trên git thật (worktree, collect, merge), sửa từ trang, dữ liệu nhúng an toàn |
| `tests/test_control.py` | `skills/control-center/scripts/control.py` trên git thật: giao batch và story, lệnh gửi trùng, duyệt, kết quả và phát hiện, merge có kiểm tra, chạy fix một issue, chuyển trạng thái, server trên máy và lệnh chờ của phiên chat |
| `tests/test_structure.py` | khung section của từng loại file: agent, command, skill, reference (CLAUDE.md § Document format) |
| `tests/test_contract.py` | tên lệnh, agent, đường dẫn `.team/` công khai (`tests/contract.json`) |
| `tests/test_commands.py` | bộ lệnh/agent/skill, file được nhắc tới tồn tại, layout `.team/`, README, manifest, `claude plugin validate --strict` |

Thêm, đổi tên hoặc xóa command/agent/skill/template → cập nhật bảng ở trên và danh sách trong `tests/test_commands.py`.

```
technical-team/
├── .claude-plugin/marketplace.json
├── package.json         lối tắt: npm test · npm run validate
├── CHANGELOG.md
├── tests/               test + validate cho plugin
├── LICENSE
├── README.md
└── plugins/team/        plugin technical-team
    ├── .claude-plugin/plugin.json
    ├── agents/          team-orchestrator + 13 agent
    ├── commands/        run + triage + standup + retrospect + control + 7 pipeline
    ├── hooks/           guard.py: commit/push, Handoff, chặn ghi tay board, trạng thái theo sự kiện (spawn, Handoff, verdict)
    ├── tools/           team_state.py (schema story/backlog, state machine, view, report, drift, close-sprint, migrate) — dùng chung (hook, orchestrator, tests)
    ├── templates/       core: STORY · ARCHITECTURE · DESIGN
    └── skills/          run-kit · specialist-rules · plan · test-process · retrospect · triage-board · control-center
```

## Liên kết và giấy phép

| | |
|---|---|
| Repo | https://github.com/Tuan-Quyen/technical-teams |
| Trang | https://github.com/Tuan-Quyen/technical-teams#readme |
| Giấy phép | [MIT](LICENSE) |
