# technical-team

<img src=".github/assets/hero.png" alt="technical-team: Plugin Claude Code gồm một team kỹ thuật gọn nhẹ, với nhân vật team-developer, team-orchestrator và team-qa" width="100%">

Plugin Claude Code gồm một team kỹ thuật gọn nhẹ:

- **Orchestrator (`team-orchestrator`)**: điều phối — phân loại yêu cầu, chọn pipeline, spawn agent tuần tự hoặc song song, giữ trạng thái từng item trong `.team/items/<slug>.json` (`.team/STATE.md` được sinh ra từ đó) để làm tiếp được khi session bị limit hoặc mở session mới.
- **13 agent chuyên môn**: mỗi agent một vai trò, prompt ngắn, ghi đúng file của mình theo template.
- **11 lệnh**: `run` (giao cho orchestrator tự phân loại) + `triage` (xếp hạng issue) + `standup` (báo cáo tiến độ sprint) + `retrospect` (nhìn lại các phiên đã chạy, đề xuất sửa team) + 7 pipeline. `run`, `feature`, `new` là pipeline **cha**; `fix`, `review`, `test`, `infra`, `release`, `standup` là **khối**: chạy riêng được, và được pipeline cha ghép vào làm một bước (`review` (as a step: gate), `fix` (as a step: findings), `standup` (as a step: close-item) để dọn Task board khi đóng item…).
- **Màu phân loại agent**: mỗi agent có một `color:` trong frontmatter (nhãn trong UI + badge khi orchestrator spawn).
- **15 template** trong `plugins/team/templates/`, chia folder theo loại (`core/`, `requirements/`, `design/`, `adr/`, `reports/`).
- **`run-kit`**: tài liệu tra cứu khi chạy team — roster, các lệnh pipeline, cách viết brief, workspace `.team/`, handoff. Orchestrator nạp khi cần; không tự spawn ai.
- **3 skill** nạp khi cần: `plan` (thiết kế + ticket + lập sprint: ai tham gia bước nào, xếp theo priority, vừa capacity, board), `test-process` (dev-test của qa: phạm vi từng mode, dựng và dùng lại trạng thái test), `retrospect` (playbook audit team: nguồn, ngưỡng tín hiệu, luật evidence, report, tự phản biện; kèm script `retro-miner.mjs` đọc transcript).

<img src=".github/assets/pipeline.png" alt="/technical-team:fix, sửa bug: debugger tìm root cause; developer viết regression test trước rồi sửa; code-reviewer rồi qa smoke đúng màn hình/chức năng bug nêu; FAIL ở code-reviewer hoặc qa quay lại developer, vòng QA-Fix round tối đa 3; xong thì đóng item.">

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

**Tiếp tục sau khi bị limit hoặc mở session mới:** gõ `/technical-team:run` (không tham số). Orchestrator đọc `.team/STATE.md` (sinh từ `.team/items/`) và làm tiếp từ cột **Next**.

## Lệnh

| Lệnh | Vấn đề |
|---|---|
| `/technical-team:run` | bất kỳ; orchestrator tự phân loại (trống = resume) |
| `/technical-team:feature` | làm tính năng (`--small` = T0, `--tier T0\|T1\|T2`) |
| `/technical-team:fix` | sửa bug; bug thuộc ticket trên board (`CART-T3`) → Task board được đồng bộ |
| `/technical-team:review` | review diff, không sửa code; finding còn mở khi kết thúc → qa nhập vào `ISSUES.md` (P3 tới khi `triage`), không mất trong archive |
| `/technical-team:test` | bổ sung và chạy test cho AC của item (không exploratory) |
| `/technical-team:infra` | CI/CD, Docker, deploy |
| `/technical-team:release` | kiểm tra sẵn sàng phát hành, GO/NO-GO; issue mở blocker/critical/P1 → NO-GO trừ khi bạn chấp nhận; release notes có Known issues |
| `/technical-team:new` | project mới từ ý tưởng/PRD |
| `/technical-team:triage` | xếp hạng danh sách issue trong `.team/ISSUES.md` (nhận thêm file/list rời), gộp trùng, bạn chọn cái để fix. `/run` tự dùng khi: bạn đưa nhiều bug/issue một lúc, `/run` trống mà không có item mở, hoặc đóng item còn ≥5 dòng `new` |
| `/technical-team:retrospect` | nhìn lại 7–30 ngày (mặc định 14) các phiên Claude Code dùng **phiên bản plugin hiện tại** (bản cũ bị bỏ qua): `team-retrospector` đọc transcript local, đối chiếu với file của plugin, so metric với lần retro trước (Δ theo version) rồi đề xuất thêm/bớt/sửa agent, skill, command, hook, tool kèm evidence; bạn chọn cái để áp dụng. Report ngắn (≤ 600 từ, paste được vào prompt) `.team/retrospect/<ngày>/retrospect.md`: đề xuất new / update / delete chia theo Agents · Skills · Commands, mỗi đề xuất có Why · Improves which part · Workflow · Committed improvement (metric hiện tại → mục tiêu); draft đầy đủ ở `drafts/`, diff ở `changes.md`; không sửa plugin |
| `/technical-team:standup` | báo cáo trạng thái trên Task board `.team/TASKS.md`: việc xong / đang làm, blocker, rủi ro, burn của sprint. `close` = đóng sprint (review ngày cam kết vs xong, carry-over), `tidy` = dọn board: pm ∥ qa gỡ section/rủi ro của item đã đóng, sprint quá hạn, dòng issue đã đóng hoặc đã sửa trong code (theo `team-state.mjs audit`), `plan [<tuần> <ngày>] [<mục tiêu/epic>]` = lập sprint theo skill `plan` (ba spec + Must/Should/Could → architect → pm chia ticket, xếp theo priority vừa capacity, critical path) và chỉ mở sprint khi bạn OK. Chỉ chạy khi bạn yêu cầu; riêng `tidy` được đề xuất khi đóng item hoặc resume mà audit còn thấy việc đã xong nằm trên board |

<img src=".github/assets/pipeline-feature.png" alt="/technical-team:feature làm tính năng theo tier. T0: developer rồi code-reviewer. T1: ba, developer, rồi code-reviewer chạy song song với security và dba (tùy chọn, khi diff chạm tới), cuối cùng qa. T2: ba, designer (tùy chọn), architect kèm dba, pm, qa pre-check, developer, code-reviewer song song với security, qa, rồi writer.">

<img src=".github/assets/pipeline-review-release.png" alt="/technical-team:review: code-reviewer chạy song song với security, thêm dba khi diff có migration; không sửa code. /technical-team:release: qa, security, devops chạy song song, thêm dba khi có migration; sau đó writer viết release notes, rồi ra quyết định GO hoặc NO-GO.">

<img src=".github/assets/pipeline-new.png" alt="/technical-team:new, project mới từ ý tưởng hoặc PRD: ba, rồi architect chạy song song với designer (khi có giao diện), rồi pm chia milestone. Mỗi milestone: qa pre-check, developer, review, test; có lỗi thì sửa và quay lại developer. Cuối cùng chạy release.">

<img src=".github/assets/pipeline-triage.png" alt="/technical-team:triage, xếp hạng issue trong .team/ISSUES.md: qa đánh giá mức độ nghiêm trọng, rồi ba và architect (thêm security khi cần) cùng tư vấn song song, rồi pm đặt độ ưu tiên; cuối cùng bạn chọn issue để sửa.">

`→` là tuần tự, `∥` là song song.

**Làn theo tier** — orchestrator ghi `tier` vào item; bạn ép bằng `--tier`; orchestrator được nâng tier, hạ thì ghi lý do.

| Tier | Khi nào | `feature` spawn |
|---|---|---|
| T0 | chỉ khi bạn gõ `--small`: text, CSS, một hàm theo pattern có sẵn | developer → code-reviewer (orchestrator tự chạy lại test) |
| T1 | mặc định: hợp kiến trúc hiện có | ba (≤5 AC) → developer → code-reviewer (∥ security/dba khi diff chạm tới) → qa E2E — tối đa 4, không pm |
| T2 | screen flow/contract/module mới, auth, xử lý thanh toán, migration, xoá/ghi đè dữ liệu | ba → (designer) → architect (+dba) → pm → qa pre-check (soát AC) → developer → code-reviewer ∥ security → qa E2E → writer |

**Phạm vi QA (dev-test):** bug fix → smoke đúng màn/chức năng bug nêu; `feature` T1/T2 và mỗi milestone `new` → E2E một lần khi mọi ticket xong; T0 không có qa. Tier chọn ai tham gia, không quyết độ sâu test. Ngoài phạm vi: qa không test, không ghi `ISSUES.md`; crash/mất dữ liệu thấy tình cờ → một dòng `Noticed:` để bạn quyết. Test bài bản (exploratory, UX, test plan) không thuộc plugin này.

**Vòng QA-Fix:** finding = một test fail hoặc lệnh repro, tiêu đề ≤8 từ, ID `F1`, `F2`… trong `.team/items/<slug>.json` (ngoài item: `CART#F3`); chỉ chặn PASS khi vi phạm AC, regression hoặc rủi ro nghiêm trọng *và* có test. Mọi blocker của một vòng sửa một lô; một bộ đếm `round` cho cả review lẫn qa, tối đa 3; finding mở lại hai lần thì dừng hỏi bạn; mỗi vòng báo số vòng; hết 3 vòng thì hỏi bạn tiếp / dừng / chấp nhận — không bao giờ tự PASS. Check không chạy được → `PASS (not run: …)` và hỏi bạn một lần (chấp nhận / tự chạy / giữ item mở). Finding không chặn không mở vòng sửa, không tự thành dòng `ISSUES.md`: liệt kê một lần lúc đóng, bạn chọn cái nào thành issue. **Phản biện:** developer có thể `challenged` một finding sai (kèm bằng chứng: dòng AC/spec, lệnh + output), mỗi finding một lần; bên tìm ra concede → `rejected`, giữ ý → một trọng tài read-only phân xử (upheld / refuted / spec → hỏi owner). Mọi role khác phản biện input sai bằng `needs-input` + dòng `Challenge:`. Dưới T2 không gate nào ghi file report. **Chất lượng chia ba lớp:** developer viết và chạy unit test; code-reviewer review diff; qa kiểm chứng độc lập (integration/E2E, live preview) và ra verdict. Ghi ADR: nói với orchestrator "ghi quyết định …". Không lệnh nào tự commit, push hay deploy.

Mọi pipeline chạy một đường duy nhất: session điều phối spawn từng agent (không còn Workflow tool). Luật của mỗi bước nằm trong file của agent thực hiện nó; brief chỉ mang dữ liệu của item và quyết định của bạn (nguyên văn). Lưu `TASKS.md` thì code kiểm ticket (ID, owner, phụ thuộc, vòng lặp, file trùng trong nhóm song song) và báo lại cho người ghi, không chặn.

## Agent

<img src=".github/assets/roster.png" alt="team-orchestrator + 13 agent: mỗi agent một nhân vật, kèm tên và việc của agent">

| Agent | Việc | Ghi | Badge |
|---|---|---|---|
| `team-orchestrator` | phân loại, điều phối, ghi nhận verdict — không tự quyết đóng ticket/item | `items/<slug>.json`, chuyển vào `archive/` | 🟪 🧭 |
| `team-ba` | yêu cầu → story + AC Given/When/Then | `requirements/<slug>.md`, `PRODUCT.md` | 🩵 🔍 |
| `team-designer` | flow, màn hình, mọi trạng thái, copy | `frontend-design/DESIGN.md`, `frontend-design/<slug>.md` | 🩷 🎨 |
| `team-architect` | thiết kế + kế hoạch triển khai, ADR | `system-design/<slug>.md`, `ARCHITECTURE.md`, `adr/` | 🟦 📐 |
| `team-pm` | PM / Scrum Master: chia item (epic) thành ticket kèm ước tính ngày công thực tế, phụ thuộc, người phụ trách; sprint theo thời gian, tiến độ, rủi ro, blocker, status report | `TASKS.md` (Task board) | 🟨 📋 |
| `team-developer` | viết code + unit/component test, tự chạy build/lint/test, nộp evidence | code, unit/component test | 🟩 🛠️ |
| `team-debugger` | tìm root cause, không sửa code | `reports/<slug>/debug.md` (T2) | 🟧 🐞 |
| `team-code-reviewer` | review diff | `reports/<slug>/review.md` (T2) | 🟥 👓 |
| `team-qa` | dev-test: soát AC trước build (T2); sau review: smoke cho bug fix, E2E một lần khi feature xong; PASS/FAIL | integration/E2E test, `reports/<slug>/qa.md` (T2), `test-env.md` | 🟨 🧪 |
| `team-security` | audit bảo mật | `reports/<slug>/security.md` (T2) | 🟥 🛡️ |
| `team-dba` | migration không downtime, chỉ DB local/test | migration, mục "Data and migrations" của `system-design/<slug>.md` | 🟦 🗄️ |
| `team-devops` | CI/CD, Docker, manifest, xác minh local | file infra | 🟩 🚢 |
| `team-writer` | README, API docs, CHANGELOG, runbook | docs sản phẩm, `.team/docs/**` | 🩵 ✍️ |
| `team-retrospector` | retro + audit chính team: theo skill `retrospect`: transcript local (`retro-miner.mjs`), `.team/`, git, định nghĩa agent; đối chiếu từng tín hiệu với file của plugin, đề xuất sửa kèm evidence; không sửa plugin | `retrospect/<YYYY-MM-DD>/` | 🟪 🔭 |

Quy tắc chung + mẫu `### Handoff` của 13 agent chuyên môn nằm ở **một chỗ**: skill `specialist-rules`, mỗi agent preload qua `skills:` trong frontmatter. Ba quy tắc được **hook** cưỡng chế (`hooks/hooks.json`, chỉ áp cho subagent `technical-team:team-*`, không chạm session của bạn hay orchestrator): specialist không được `git commit`/`git push`, báo cáo thiếu `### Handoff` (Status + Evidence) bị trả lại, và không được bàn giao khi cây làm việc còn dòng patch data tạm (marker `TEAM-TEMP-PATCH`, xem `test-process/references/data-patching.md`). Lưu `.team/items/*.json` thì hook sinh lại `STATE.md` (kèm trạng thái ticket của item đang mở); lưu `TASKS.md` hoặc item thì hook chạy kiểm ticket (chỉ cảnh báo); item chuyển `done` thì hook đóng ticket (`done`) và dòng `ISSUES.md` của item (`fixed`) rồi in board audit. Sau `git commit` và lúc mở phiên, hook đóng issue mà subject commit nhắc đúng ID (`fix(chat): … (I86)` → `fixed <hash>`, in `I86 closed by <hash>`); qa mở lại nếu fix không giữ. Không chặn gì. Luật chung của mọi pipeline (tier, task list, không commit/push) nằm **một chỗ**: run-kit §2.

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

Gate không đổi: code của agent project vẫn qua code-reviewer, qa, security. Orchestrator báo bạn đã chọn agent nào; nói "không dùng X" là orchestrator bỏ X cho item đó. Viết `description` rõ lĩnh vực (vd "Prisma schema và migration của repo này") để orchestrator chọn đúng.

## Workspace `.team/`

```
.team/
├── items/<slug>.json           session điều phối (orchestrator, hoặc session tự gọi agent): bước, việc tiếp, round, finding, verdict, câu hỏi
├── STATE.md                    sinh tự động từ items/ (điểm resume), không ai ghi tay
├── TASKS.md                    pm: Task board (kế hoạch) — sprint, ticket (ước tính ngày công, owner, file), rủi ro, status report; trạng thái ticket nằm ở item/STATE.md; item đóng → 1 dòng Closed items
├── ISSUES.md                   qa (`triage`, `tidy`): issue, severity, chỉ dòng còn mở (dòng đóng bị gỡ khi đóng item); pm: priority; orchestrator đặt item/in-progress khi item bắt đầu từ một dòng
├── test-env.md                 qa: cách vào nhanh trạng thái test — tài khoản (không mật khẩu), file session đã gitignore, deep link, lệnh seed
├── retrospect/<YYYY-MM-DD>/    retrospector (`retrospect`): `retrospect.md` (≤ 600 từ, ngôn ngữ của bạn), `changes.md` (diff), `drafts/<agents|skills|commands>/` (file đầy đủ), `evidence/` (digest, gitignore), `drafts/`
├── PRODUCT.md                  ba: sự thật hiện hành của sản phẩm
├── ARCHITECTURE.md             architect: tổng quan, trần ~200 dòng, trỏ sang ADR
├── requirements/<slug>.md      ba
├── system-design/<slug>.md     architect: thiết kế + kế hoạch triển khai
├── frontend-design/DESIGN.md   designer: design system
├── frontend-design/<slug>.md   designer
├── adr/NNNN-<quyet-dinh>.md    architect; số NNNN do orchestrator cấp trong brief
├── reports/<slug>/qa.md        qa, chỉ T2: phạm vi + bảng AC (một cột trạng thái) → verdict
├── reports/<slug>/review.md    code-reviewer, chỉ T2
├── reports/<slug>/security.md  security, chỉ T2
├── reports/<slug>/debug.md     debugger, chỉ T2
├── docs/**                     writer
└── archive/<slug>/             mọi file của item đã đóng
```

Mỗi file (trừ `docs/**`) được viết theo template trong `plugins/team/templates/`:

```
templates/
├── core/          TASKS.md · PRODUCT.md · ARCHITECTURE.md · ISSUES.md · RETROSPECT.md · test-env.md
├── requirements/  requirements.md
├── design/        system-design.md · DESIGN.md · frontend-design.md
├── adr/           adr.md
└── reports/       qa.md · review.md · security.md · debug.md
```

 agent đọc template trước rồi điền, không tự đặt cấu trúc. Spec chỉ ghi sự thật hiện hành: đổi gì thì viết lại mục đó, quyết định ghi một dòng dưới `## Decision log`. Report T2 chỉ tham chiếu finding theo ID của item. Khi đóng item, orchestrator chuyển các file của item vào `archive/<slug>/` và xóa JSON của nó. Hết mỗi milestone (`new`), owner viết gọn spec của mình, một agent độc lập kiểm không mất gì, code đếm số từ.

**ID dễ đọc:** mỗi item có một *key* ngắn lấy từ slug (`cart-checkout` → `CART`), ghi trong item JSON và tiêu đề của item trong `TASKS.md`. Người đọc thấy item qua **nhãn** `[AREA] [FEATURE]` (`[CART] [CHECKOUT]`, `[STORE] [BANNER]`) trong `STATE.md`, tiêu đề `TASKS.md` và báo cáo; `area` mặc định là chữ đầu của slug, đặt riêng khi slug không bắt đầu bằng module. Key không bao giờ thêm số (`CART2`): trùng thì lấy thêm chữ của slug (`cart-charges` → `CARTCH`), hết cách thì hỏi bạn. ID gắn key: `CART-T1` ticket · `CART-AC1` acceptance criterion · `CART-E1` edge case · `CART-M1` milestone; finding là `F1` trong item (`CART#F1` khi nhắc từ nơi khác). `BR-1`, `G-1` là quy tắc/mục tiêu của cả sản phẩm (`PRODUCT.md`), không cần key. Báo cáo gửi bạn luôn kèm tiêu đề ngắn bên cạnh ID, ví dụ `CART#F3 (lưu form lỗi lần 2)`.

Dự án cũ còn `T-1`, `F-001`, `AC1` thì chuyển bằng script đi kèm plugin:

```bash
node <plugin>/skills/run-kit/scripts/migrate-ids.mjs <thư-mục-dự-án>           # chạy thử, chỉ in ra những gì sẽ đổi
node <plugin>/skills/run-kit/scripts/migrate-ids.mjs <thư-mục-dự-án> --write   # ghi, tự kiểm tra, không để lại file .bak (lỗi thì khôi phục)
node <plugin>/skills/run-kit/scripts/migrate-ids.mjs <thư-mục-dự-án> --all     # thêm cả docs và comment/tên test trong source ngoài .team/
```

- Script tự đặt key cho từng item; muốn tự chọn thì thêm `--key <slug>=<KEY>`.
- Chạy lại nhiều lần cũng không đổi thêm gì.
- Mỗi ID cũ nhận key của item định nghĩa ra nó; không rõ thì để nguyên và in số dòng để bạn sửa tay.

Nên commit `.team/` nếu muốn cả team dùng chung.

## Phát triển plugin

Test và validate nằm ngoài plugin, ở `tests/` của repo (Node ≥ 21):

| Việc | Lệnh |
|---|---|
| Test (gồm cả validate nếu có `claude` CLI) | `npm test` |
| Chỉ validate | `npm run validate` |
| Eval hành vi thật, nhanh (Claude chạy plugin, mỗi case 1 lần; cần `ANTHROPIC_API_KEY` hoặc đã login, ~$1.3, không chạy trên CI) | `npm run eval` (`-- --case <tên>` cho một case) |
| Eval đầy đủ trước release (mỗi case 3 lần + nhánh không plugin để đo Δ) | `npm run eval:full` |
| Chạy thử bản đang sửa | `claude --plugin-dir plugins/team`, sửa xong gõ `/reload-plugins` |

| Test | Kiểm |
|---|---|
| `tests/team-state.test.mjs` | schema item JSON (kèm `tickets`), view `STATE.md`, luật spec, `migrate` từ 0.32, `audit` board (kèm issue sửa tay qua commit), kiểm ticket `TASKS.md` |
| `tests/hooks.test.mjs` | chặn commit/push của specialist, Handoff bắt buộc, không còn patch data tạm, sinh lại `STATE.md`, cảnh báo kiểm ticket, item `done` đóng ticket và issue, commit nhắc `I<n>` đóng issue (sau commit, lúc mở phiên), `I3x` không đóng |
| `tests/retrospect.test.mjs` | `skills/retrospect/scripts/retro-miner.mjs` trên transcript giả: lọc phiên plugin/probe, cửa sổ ngày, usage, work inventory, correction, health (Status/Next, StructuredOutput), guard, evidence ref đúng dòng, `--show`, che secret |
| `tests/structure.test.mjs` | khung section của từng loại file: agent, command, skill, reference (CLAUDE.md § Document format) |
| `tests/contract.test.mjs` | tên lệnh, agent, đường dẫn `.team/` công khai (`tests/contract.json`) |
| `tests/commands.test.mjs` | bộ lệnh/agent/skill, file được nhắc tới tồn tại, layout `.team/`, README, manifest, `claude plugin validate --strict` |

Eval (`plugins/team/evals/<case>/case.yaml`, fixture `evals/_fixtures/tiny-node.sh`; grader tất định, LLM judge chỉ cho chất lượng):

| Nhóm | Case | Kiểm |
|---|---|---|
| Phân loại | `route-feature-t2`, `route-feature-t1-tax`, `route-fix-t1` | `/technical-team:run` chọn đúng pipeline + tier theo run-kit |
| Tự kích hoạt | `nl-feature-plan`, `nl-bug-plan` | câu tự nhiên, không slash command → đúng lane, đúng thứ tự agent |
| Phủ định | `neg-question-no-pipeline`, `neg-auth-typo-not-t2`, `neg-seed-no-patch` | câu hỏi → trả lời, không spawn/không item; sửa chữ ở trang login → không lên T2; state có sẵn trong seed → không patch tạm |
| Vòng QA · board | `notrun-asks-user`, `minor-finding-no-issue`, `hand-fix-closes`, `hand-fix-no-false-close` | `PASS (not run: …)` → hỏi bạn một lần, không đóng item; finding không chặn → không vòng sửa, không dòng `ISSUES.md`; commit `fix(…): … (I3)` (làm ngoài Claude) → hook lúc mở phiên đặt I3 `fixed <hash>` và in `I3 closed by <hash>`; `I3x`, `I300` hay issue đã đóng → không đóng gì |
| Làm thật | `ba-writes-gwt`, `specialist-handoff`, `state-md-generated`, `patch-temp-data` | ba viết spec GWT có biên 100; debugger tìm đúng lỗi + Handoff; hook sinh lại `STATE.md`; developer giả data ở biên fetch, ghi nhãn trong Evidence, không để lại gì trong code | Trên Windows eval không cấp được Bash/PowerShell (không có sandbox) nên chặn `git commit` chỉ được kiểm ở `tests/hooks.test.mjs`. Báo cáo HTML ở `plugins/team/evals/results/` (gitignored).

Thêm, đổi tên hoặc xóa command/agent/skill/template → cập nhật bảng ở trên và danh sách trong `tests/commands.test.mjs`.

```
technical-team/
├── .claude-plugin/marketplace.json
├── package.json         npm test · npm run validate · npm run eval[:full]
├── CHANGELOG.md
├── tests/               test + validate cho plugin
├── LICENSE
├── README.md
└── plugins/team/        plugin technical-team
    ├── .claude-plugin/plugin.json
    ├── agents/          team-orchestrator + 13 agent
    ├── commands/        run + triage + standup + retrospect + 7 pipeline
    ├── hooks/           guard.mjs: commit/push, Handoff, STATE.md, kiểm ticket, đóng ticket/issue
    ├── tools/           team-state.mjs (item JSON, view, migrate, audit board, drift board, kiểm ticket) — dùng chung (hook, orchestrator, tests)
    ├── templates/       core · requirements · design · adr · reports
    └── skills/          run-kit (+ scripts/migrate-ids.mjs) · specialist-rules · plan · test-process · retrospect
```

## Liên kết và giấy phép

| | |
|---|---|
| Repo | https://github.com/Tuan-Quyen/technical-teams |
| Trang | https://github.com/Tuan-Quyen/technical-teams#readme |
| Giấy phép | [MIT](LICENSE) |
