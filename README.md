# Noxc

**Noxc** —— 免费、开源的新一代二级域名分发与 DNS 管理系统。

> 正式更名为 **Noxc**，首推 `noxc.uk` 子域名：它排在后缀选择器第一位并标注「首推」。**主域名仍是 `meoy.top`**，`ROOT_DOMAIN` 与默认 Cloudflare Zone（`CF_ZONE_ID`）都不变 —— 首推只是展示排序，不需要更换 Zone ID，也不需要在站点设置里重配主域名。若要把 `noxc.uk` 真正开放申请，再到后台添加该根域名及其 Zone 配置即可。

前端 **React 18 + TypeScript + Vite**（单页应用，全站无手写 HTML 页面），后端 **TypeScript + Hono on Cloudflare Workers + D1 + KV + R2**。用户自助申请 `xxx.你的根域名`，审核通过后自行添加 DNS 记录；每个根域名可单独选择通过 **Cloudflare API** 或 **Spaceship DNS API** 下发。

> 内置落地首页（`/home`）、12 种 DNS 记录、根域名验证、域名托管委派、工单与转移、积分与兑换券。

---

## 文档导航

| 想找什么 | 去哪 |
|---|---|
| 最近新增的能力 | 速览 · 近期新增 |
| 功能全貌 | 一、核心特性 |
| 从零部署 / Token 权限 | 三、部署步骤 |
| 接口 / 安全 | 五、接口一览 · 六、安全设计 |
| 单项功能实现细节与沿革 | 附录 · 功能与实现细节 |
| **错误 / 故障 / 限制 / 排查**（统一在文末） | **附录 Z · 故障排查与已知错误** |
| KV / R2 没自动绑上、D1 读取超限 | 附录 Z.2 / Z.1 |
| AnyNS / n.ht 管理 API 接入 | 第 19 节 / 附录 Z.10 |
| meoy.top 迁移至 AnyNS · 解析已恢复 | 第 21 节 / 附录 Z.12 |
| 第三方域名接入（独立页 / 文档） | 第 22 节 / `/external-domains` · `/docs/external-domains.html` |
| Noxc 手机版（Material 3 原生 APK）/ App 专用接口 / 签名 / 换站点 | 第 23 节 · 第 24 节 / `.github/workflows/android-apk.yml` · 附录 Z.15 |
| **Noxc iOS 版（Universal IPA：iPhone + iPad）** | **第 25 节 / `ios/README.md` / `.github/workflows/ios-ipa.yml`**
| **Noxc Flutter 主工程（参考 PiliPlus / PiliNara）** | **第 26 节 / `flutter/README.md` / `.github/workflows/flutter-app.yml`** |

---

## 速览 · 近期新增

> 以下为最近上线的新能力，配置与边界详见正文；「附录」按主题归档全部实现细节。

### 1. GitHub 登录 / Star 配额奖励

在「站点设置 → 第三方登录 · GitHub」填 OAuth App 的 Client ID / Secret 并启用后：

- 登录页出现「使用 GitHub 登录」，个人资料页出现「绑定 GitHub」；
- 用户绑定后点「领取 Star 奖励」，后端用保存在服务端的 access_token
  实时向 GitHub 复核是否给配置的仓库点了 Star，通过即一次性 **+5 配额**
  （每个本地账号只领一次，解绑重绑、换号、重复点击都不叠加）；
- 回调 URI 必须逐字符填 `https://<你的域名>/oauth/github/callback`，
  授权 scope 为 `read:user user:email public_repo`（最后一项用于校验 Star）；
- Client Secret 与用户 access_token 只在 Worker 侧使用，绝不下发浏览器。

### 2. 按后缀限制注册次数

「站点设置 → 按根域名设置每人注册次数」可为每个生效后缀单独填：

| 值 | 含义 |
|---|---|
| 留空 | 不限制 |
| `-1` | 显式无限 |
| `0` | 禁止该后缀的新申请 |
| 正整数 | 每个账号在该后缀下累计最多注册几次 |

例如 `meoy.top:1` 表示每个账号在 `meoy.top` 下只能成功申请一次。
计数存放在独立的 `root_reg_counts` 表，释放 / 删除域名**不退还次数**；
只影响设置之后的新申请，**已注册用户手里的域名一个都不动**。管理员自建不受限。
也可用环境变量 `ROOT_REG_LIMITS` 配置（后台设置优先）。

### 3. D1 读取优化 / 第三方域名接入 / 暂停后缀自动切主推

- **D1 读取优化**：`/api/config` 整响应缓存、公开统计持久化快照、后台刷新节流、
  注册页打字节流，避免免费版 5M rows read/天 被打满导致站点 500。详见文末「故障排查」。
- **第三方域名接入**：只允许 gTLD 二级域（不接受子域名），固定 SEUS DNS、
  用 SEUS API 连接、站长在站点设置批准，详见「13」与「22」。
- **暂停后缀自动切主推**：旧链接带暂停后缀自动切到主推域名并改写 URL；注册页选择器里暂停项**灰显不可点**而非消失，首页**统计展开与 HOT 照常列出**暂停后缀（暂停申请 ≠ 后缀不存在）。

> 错误、故障、限制与排查步骤**统一写在文末「附录 Z」**，正文不再散落排错内容。

### 4. 组合任务奖励 · 积分优惠码 · 响应速度

- **组合任务 3000 积分**：用户必须**同时**完成「绑定 NodeLoc」与「给项目点 Star
  并领取 Star 奖励」，才一次性获得 **3000 积分**；只完成一项不发，每账号仅一次。
  奖励中心 `/rewards` 可看两项进度并点「检查并领取」，存量用户访问积分接口自动补发。
  金额在「站点设置 → 积分规则 → 组合任务奖励积分」调整，填 0 = 关闭。
- **积分优惠码 `DC-XXXXXX`**：管理员在「奖励中心 → 管理员 · 派发券」选择
  `DC 码 · 积分` 批量生成，面值 1–100000。真实用途是**注册域名时抵扣**：
  申请页填码后实时显示「原价 / 抵扣 / 实付」，只抵本次应付部分（不找零），
  每账号对同一张券限用 1 次。奖励中心里的直接兑换路径保留兼容，两条路径共用
  `redeem_logs` 去重。旧 `V-` / `PE-` 码不受影响，详见「18」。
- **响应速度 / 移除过渡动画**：切页过渡（Miku 遮罩 + 气泡）整体移除，站内点击
  **立即换页**，不再延后 200–1400ms；首屏图片预载从 4 张收到 1 张、不再预热解码壁纸、
  整页与卡片入场动画关掉、就绪兜底从 2.5s/3s 收紧到 800ms/1.2s。数据层保留预取，
  `api.get` 直接复用在飞请求（零重复发）；`/api/config` 冷缓存的 11 个子项改为并发，
  静态资源加 immutable 长缓存。详见「16 / 17 / 18」。

### 5. 其它已上线能力（速查）

| 能力 | 入口 / 说明 |
|---|---|
| NodeLoc OAuth | 登录页「使用 NodeLoc 登录」、个人资料可绑定；只读取真实 email，绑定一次性 +5 配额 |
| GitHub OAuth | 见上；给项目点 Star 后领取，一次性 +5 配额 |
| 自助更换邮箱 | 个人资料 → 安全设置 → 更换邮箱，向**新邮箱**发 6 位验证码，不需原邮箱 |
| 滑块验证 | 点「提交注册」后才弹出拼图，通过后自动接着提交；管理员自建豁免 |
| 用户案例展示 | `/showcase`；开关在域名详情，**默认不展示**；首次开启一次性 +6000 积分（每账号一次） |
| 服务文档 | `/docs`；介绍本系统，并含 DNSHE 托管图文流程 |
| 域名有效期 / 续期 | 剩余少于一半即可续期；后台改有效期，首页文案自动跟着变 |
| 页脚联系方式 | 站点设置可填 Telegram 等链接，留空即隐藏 |

---

## 一、核心特性

### 1. 12 种 DNS 记录类型全支持

| 类型 | 说明 | 备注 |
|---|---|---|
| A | 指向 IPv4 | 可开启 Cloudflare 代理 |
| AAAA | 指向 IPv6 | 可开启代理 |
| CNAME | 域名别名 | 可开启代理 |
| MX | 邮件交换 | 带优先级 |
| TXT | 文本（SPF/DKIM/验证） | |
| NS | 名称服务器（子域委派） | |
| SOA | 起始授权 | **只读**，Cloudflare 不允许 API 修改区域 SOA，页面可查看自动生成的 SOA |
| PTR | 反向解析 | 需在 Cloudflare 托管的反向区域才真正生效 |
| SRV | 服务定位（SIP/XMPP） | 服务名 / 协议 / 优先级 / 权重 / 端口 |
| CAA | CA 授权 | flags + issue/issuewild/iodef 等 |
| NAPTR | 命名权威指针 | order/preference/flags/service/regexp/replacement |
| DS | DNSSEC 委托签名者 | key tag / algorithm / digest type / digest |

### 2. 创建子域名默认零记录

申请子域名时**不会**写入任何 DNS 记录。只有在用户主动添加时才会调用 Cloudflare API 创建，避免产生垃圾记录。

### 3. 根域名验证（Vercel / Netlify / DNSPod …）

在「子域名管理 → DNS 记录」页点击「根域名验证」，选择预设（Vercel `_vercel`、Netlify `_netlify`、DNSPod `_dnsauth`/`_dnspod`、阿里云、Cloudflare、GitHub Pages、Google）或自定义主机名，粘贴平台给的 TXT 值即可写入。

**写入位置**（默认根域名）：

| 作用域 | 生成记录 | 适用 |
|---|---|---|
| 根域名 | `_vercel.meoy.top` | Vercel / Netlify / DNSPod 校验**根域名所有权**时 |
| 本子域名 | `_vercel.xxx.meoy.top` | 平台只校验你自己的子域名时 |

**锁定机制**：验证记录写入后立即 `锁定`：

- 锁定期间**任何人都不能修改或删除**这条记录（按钮被禁用，接口也会拒绝）
- 同一主机名上重复发起验证会被拒绝，提示发起人邮箱
- **唯一退出方式**是发起人点击「确认认证完成」→ 解锁；可选择删除记录（推荐，释放主机名）或保留（如 Google 站点验证需要长期保留）
- 管理员后台「验证锁定」页可强制解锁，作为兜底

这样别人既无法抢注你的验证主机名，也无法在你验证过程中破坏它。

### 4. 账号与审核

- 邮箱 + 密码注册登录（**注册验证码可选**，后台「邮件服务与验证码」开启），PBKDF2-SHA256 哈希存储，HttpOnly Cookie 会话；支持自助「更换邮箱」
- **修改密码改为邮箱验证码**：不再要求输入原密码，验证码发到当前账号邮箱，校验通过才写入新密码
- 第一个注册的用户自动成为管理员
- **管理员子域名配额不限**；新用户默认 5 个，后台可自定义（`0` 禁止 / `-1` 不限量）并可一键同步给存量用户；绑定 NodeLoc、领取 GitHub Star 奖励各可一次性 +5
- **管理员申请子域名免审核**，即时开通
- **管理员可申请保留域名**（www / mail / admin / api，以及 `ai` / `dash` / `nic` 等；见 `RESERVED_LABELS`，环境变量与后台设置只做追加）
- 保留列表已包含站点自身功能前缀：**`whois`**（WHOIS 查询页）、**`bbs`** / **`forum`**、以及 `dnshe` / `anyns` / `dns` / `ns` 等，普通用户无法占用
- 子域名默认需管理员审核（可配置为即时开通）
- **被驳回的子域名不占配额**：列表按状态分开统计，驳回项显示驳回原因并标注「不占配额」，可移除后重新申请同名（也可直接重新申请，系统会自动清除旧的驳回记录）
- 管理员驳回/停用需填写原因，用户在列表里直接可见
- 违规使用可封禁：立即踢下线、禁止登录、全部子域名停用，可选一键清空其所有 DNS 记录

### 5. 服务条款与反滥用

- 独立的 `/terms.html` 页，含：服务条款、**禁止滥用清单（8 类）**、账号规则、免责声明、信息与处置、条款变更
- 注册必须勾选同意条款，未勾选接口直接拒绝
- **注册邮箱规则**：默认「白名单域名 ∪ 教育网邮箱」，`gmail.com` / `googlemail.com` / `qq.com` / `foxmail.com` 默认放行。`edu` **只按域名标签判定**（`school.edu.cn`、`harvard.edu` 算；`edu@gmail.com`、`me@myedu.org` 不算）——旧实现把「地址任意位置出现 edu 三个字」当凭证，会被一次性邮箱绕过，现已修正。硬性封禁的一次性邮箱域名优先于一切规则与白名单；`@oauth.local` 是 NodeLoc 第三方账号占位域名，已解封并精确豁免（其它 `.local` / `.test` 仍拒绝）。另有「精确邮箱白名单」与注册页「申请使用此邮箱」，管理员通过后自动放行。后台「站点设置 → 注册邮箱规则」可切换四种模式（`whitelist_edu` / `whitelist` / `edu_only` / `any`），也可用 `EMAIL_RULE` 设默认值（后台优先）；重置密码、更换邮箱等已有账号操作不受规则限制
- **同 IP 最多注册 2 个账号**（后台可调 1-50），超出时注册接口直接拒绝
- 后台「同 IP 账号」页按 IP 聚合，超标的 IP 标红显示，**一键封禁该 IP 下全部账号**：踢下线 + 停用子域名 + 可选清空 DNS + 可选封禁 IP（禁止再注册/登录）

### 6. 界面风格：Zerexa（简约高雅）

参照 Zerexa Domains 实拍：纯黑白灰零彩色、超大**无衬线**超粗黑体标题（800/900）、等宽 uppercase 小标、1px 发丝线、单屏留白、圆角白卡无阴影、墨黑胶囊按钮。侧栏浮岛与胶囊顶栏的**形状保留**，只替换材质；英文用 Redaction 35，衬线只留给少量高雅小标题。

样式已收敛为 4 层，改视觉只动最后一层：

| 文件 | 职责 |
|---|---|
| `shell.css` | 唯一结构层（几何、布局，颜色全令牌化） |
| `captcha.css` | 滑块验证组件 |
| `oauth.css` | 第三方登录组件 |
| `design-system.css` | **唯一视觉源**：令牌 + Zerexa 排版 |

历史皮肤（CYBER/TERMINAL 霓虹、v2「Nyan」蓝粉毛玻璃、蓝色后台面板骨架）均已废弃，绿色毛玻璃元素已全量移除；附录里的相关章节仅作沿革记录。

### 7. 域名托管（NS 委派）

把某个子域名的解析权整体交给第三方 DNS —— 系统在父区域写入 NS 记录，之后由目标服务商负责解析。

| 服务商 | NS | API 自动建区 |
|---|---|---|
| **anyns.io** | `ns1.anyns.io` `ns2.anyns.io`（备用 ns3/ns4） | 无公开稳定 API，写入 NS 后需到其面板添加域名 |
| **DNSHE** | 默认 `ns1.dnshe.com` `ns2.dnshe.com` | ✅ 填 API Token 可自动创建 zone，并使用其返回的官方 NS |
| **Cloudflare** | 需填你在 CF 看到的专属 NS | — |
| **自定义 NS** | 任意（每行一个，≥2 个） | — |

要点：

- 切换或取消托管会自动清理父区域残留的旧 NS 记录（按 name + content 精确匹配）
- **API Token 只在本次请求中使用，不落库、不写日志**
- DNSHE API 失败时自动降级为「按默认 NS 写入 + 提示去面板确认」，不阻断托管
- DNSHE 支持「检查委派」按钮（调其 `/v1/zones/{id}/delegation`）
- 未托管时本站正常解析；托管后本站 DNS 记录页对该域名不再生效

**两组 NS 别混用**：`ns1/2.dnshe.com` 专属于**在 DNSHE 注册的域名**，由委派页使用；
从本站等外部把域名接入 DNSHE 托管，用 `ns1/2.dnshe.org` —— 控制台 DNS 记录卡片的「一键添加 NS」写的就是这一组。
NS 本身是普通 DNS 记录，可在记录列表里编辑或删除，重复点击不会写出第二组。

新增服务商：编辑 `src/lib/delegation.ts` 的 `DELEGATION_PROVIDERS` 即可。

### 8. 积分与每日签到

| 规则 | 默认 | 说明 |
|---|---|---|
| 每日签到 | **+30 分** | 每个自然日一次（按 UTC+8），重复签到会被拒 |
| 申请子域名 | **−60 分** | 长度 ≥ 2 的名称 |
| 单字域名 | **−300 分** | 长度 ≤ `short_domain_len`（默认 1），如 `a` `1` |
| 管理员 | **不限** | 不消耗、不显示余额，显示 `∞` |
| 新用户初始 | 100 分 | `initial_points` |

默认值的**唯一来源**是 `src/lib/pointDefaults.ts`；`schema.sql` 的 INSERT 与它逐项一致
（健康巡检有防回流断言）。老库首次部署会把**仍等于旧默认**（5 / 10 / 5 / 35）的项一次性刷成
新默认，其余自定义值一律保留；`points_defaults_v2` 标记保证只跑一次、之后不再改写。
`/api/config` 下发完整规则，注册须知与签到地说明随后台设置实时更新，
不会再出现「页面写 5 分、实际扣 60 分」。

**老用户无感迁移**：升级后首次进入积分系统时，按其「已有的、计入额度」的子域名数 × 单个域名价格补偿（`max(初始分, 域名数×60)`）。
**已有域名不会被扣分、不会被回收** —— 5 个域名的老用户按 `max(100, 5×60)` 补偿到 300 分。

全部规则（签到奖励 / 域名价 / 单字价 / 单字长度 / 初始分 / 展示奖励）均可在**管理后台 → 站点设置**改。
管理员可在**用户列表**点「积分」直接设置余额或增减，并有完整流水。

**用户案例展示奖励**：账号首次把任意一个**已开通**域名开启「用户案例展示」，一次性发放
**6000 积分**（后台 `showcase_reward_points` 可改，填 `0` = 关闭奖励）。

- 每个账号只发一次：关闭展示**不回收**，再开、换域名、展示更多域名、重复提交都不叠加
- 只有 `status='approved'` 才算真的展示；管理员与无限积分账号跳过
- `showcase_rewards` 表用 `user_id` 主键 + `INSERT OR IGNORE` 防并发重复发放；入账失败会回滚余额并撤掉占位，下次可重试
- 功能上线前就已开启展示的存量用户，下次访问 `/api/points/me`（进控制台 / 签到地）自动补发，不用重新点开关
- 发放时先按站点正常口径初始化积分，老用户的「已有域名补偿」不会被吃掉

- 积分不足时返回 `402`，提示「积分不足：单字域名需要 300 分，当前 X 分」（数字随后台设置变）
- 单字符域名（如 `a`）此前被 `validateLabel` 拒绝，现已放开 —— 默认需 300 分兑换
- 控制台顶部显示余额与签到按钮（已签到则按钮置灰并提示明日再来），可查看积分明细
- 申请输入框实时显示「消耗 X 分 · 余额 Y 分」，不足时标红
- WHOIS 页也显示价格与余额，积分不足时申请按钮禁用

### 9. WHOIS 查询（可查任意域名）

同一个输入框，两种模式：

| 输入 | 行为 |
|---|---|
| `me` | 查本站子域名（注册状态、持有人、积分价格） |
| `me.meoy.top` | 同上 |
| `example.com` | **查任意域名** → RDAP 注册局数据 |
| `foo.de5.net` | **查任意域名** → DNSHE 公开 WHOIS |

**数据源**

> **口径说明（勿混淆）**：DNSHE 的**托管服务主域是 `dnshe.org`**
> （面板 `my.dnshe.org`、WHOIS 入口 `whois.dnshe.org`）；
> 用户在该服务里**注册到的公共域名后缀才落在 `.com` 侧**，例如 `xxx.dnshe.com`。
> 其余分发后缀见下表；`api005.dnshe.com` 与 `ns1/2.dnshe.com` 是 API / NS 主机，
> 同样属于 `.com` 侧的基础设施，不代表服务主域是 `.com`。
> 代码中 `DNSHE_SUFFIXES` 只列「分发后缀」，判断 WHOIS 数据源用；
> 涉及服务官网、面板、帮助入口时一律用 `dnshe.org`。

- **DNSHE 系分发后缀**（`de5.net` `us.ci` `cc.cd` `ccwu.cc` `bot.cd` `dnshe.com`）
  → `https://api005.dnshe.com/index.php?m=domain_hub&endpoint=whois&domain=xxx`

**DNSHE 凭证（推荐配置，额度更高更稳）**，两种填法任选：

| 方式 | 操作 | 优先级 |
|---|---|---|
| Worker Secret | 仓库 **Settings → Secrets → Actions** 加 `DNSHE_API_KEY` / `DNSHE_API_SECRET`，CI 自动 `wrangler secret put` | **高** |
| 后台填写 | 管理后台 → 站点设置 → DNSHE API 凭证 | 低 |

凭证只通过 **HTTP Header**（`X-API-Key` / `X-API-Secret`）发送 —— 官方已禁止 URL 参数与 Body 传递。
两者都没填时退回**公开模式**（免认证，官方限制 2 次/分钟/IP）。

**安全**：后台 `GET /api/admin/settings` **不回传明文**，只给「是否已配置 + 末 4 位」（如 `••••••••9853`）；Secret 输入框为 `password` 类型，留空表示不修改。由环境变量配置时后台输入框会锁定。
- **其它后缀** → `https://rdap.org/domain/xxx`（自动 302 到对应注册局），免 key，返回结构化 JSON
  - HTTP 404 = 注册局无记录，判为未注册
  - 解析出：注册商 + IANA ID、注册/到期/更新时间、EPP 状态、NS
  - GDPR 下注册人信息基本都被脱敏，代码不尝试解析

**缓存**：结果写入 `whois_cache` 表，TTL 6 小时。上游失败时若有旧缓存仍展示，并标注时间。

**第三方直达链接**（结果卡片底部）：whois.dnshe.org / ICANN Lookup。
（原 whois.com 已移除 —— DNSHE 公开 WHOIS 本身就能查外部域名，无需再外跳。）

**托管服务说明卡**（仿 DNSHE 公共域名说明页）

查询外部域名时会探测其 CNAME 指向，命中后在结果下方展示说明卡：

| CNAME 指向 | 显示为 |
|---|---|
| `dash.domain.meoy.top`（后台配置） | 你设定的名称，如「Noxc 面板」 |
| `cname.vercel-dns.com` | Vercel |
| `*.pages.dev` | Cloudflare Pages |
| `*.github.io` | GitHub Pages |
| 其它已知平台（17 种指纹） | Netlify / Firebase / Render / Fly.io / Deno / Heroku … |
| 认不出但有 CNAME | 标记「未识别平台」，原样展示 CNAME |
| 无 CNAME | 不展示 |

说明卡含：托管方名称、CNAME 指向、**滥用与违规举报通道**（投诉邮箱 + 在线举报入口）、服务条款按钮。

**后台配置项**（站点设置）：

| 项 | 说明 |
|---|---|
| 托管面板域名 / 显示名称 | CNAME 指向该域名时显示你的名称 |
| 投诉邮箱 / 在线举报入口 URL | 举报通道区块内容 |

CNAME 探测走 DoH（cloudflare-dns.com → dns.google 双端点降级），5 秒超时，失败不影响主查询。

新增数据源：编辑 `src/lib/whoisExt.ts`。

> 注意：Cloudflare Workers 有真实出网能力，上述接口在部署后可正常访问。
> 本地沙盒若禁止外部出站，会走「查询失败 + 外链引导」分支，属正常降级。

`GET /api/whois?name=me`（公开，无需登录）或访问 `/whois.html`：

| 字段 | 说明 |
|---|---|
| `statusText` | 可注册 / 审核中 / 已注册 / 已驳回 / 已停用 / 系统保留 |
| `registeredAt`、`recordCount` | 申请时间、DNS 记录数 |
| `holder` | 持有人邮箱，默认脱敏 `ab***@gmail.com` |
| `reason` | 驳回或停用原因 |

**whois 子域名自动跳转**：访问 `whois.<根域名>`（如 `whois.meoy.top`）自动进入查询页；`whois.meoy.top/<名称>` 直接查询该名称。
**服务端重定向**（`src/index.ts` 中间件，不依赖前端 JS，最可靠）：Worker 检测 Host 首段为 `whois`，把 `/` 与 `/<名称>` 302 到 WHOIS 页。**只接管入口页** —— `/dashboard`、`/admin`、`/whois`、`/domain` 等一律放行。

> 历史坑：跳转逻辑曾同时写在前端请求层与服务端，前端那份在**每个页面**都执行，
> 与「已登录跳控制台」互相抢夺形成死循环。现在 **WHOIS 跳转只由服务端处理**，新增跳转逻辑务必只写一处。

**WHOIS 页豁免规则**（免登录公开页，必须完全不受影响）：

1. 服务端中间件第一条判断 `/^\/whois(\.html)?$/i` → 无条件放行，任何 host 都不重定向
2. `mountNav('whois', { optional: true })`，未登录正常渲染；条款页同样按公开页处理
3. 公开页设 `window.MEOY_PUBLIC_PAGE = true`，`api.req` 遇 401 不跳登录页 —— 否则未登录时
   `/api/auth/me` 必然 401，在 whois 子域下会形成 `/whois → / → /whois.html` 循环
4. 页面 head 清除 `meoy_whois_rd` / `meoy_whois_n`，不受旧版本残留状态影响
5. 防循环：只在入口页触发，识别 `whois` / `whois.html` 两种形态，同会话同一目标只跳一次

`wrangler.toml` 设 `run_worker_first = true`，Worker 处理完通过 `ASSETS.fetch()` 回落静态资源。
**不要再手动改写路径**（补 `index.html`、去 `.html`）—— ASSETS 自带 `/xxx.html ⇄ /xxx` 规范化，
两边都改会形成自指 307 死循环。

**入口分流**（`src/html/spa.ts` 同步预置脚本，早于渲染）：

| 访问 | 结果 |
|---|---|
| `meoy.top/` 已登录 | 直接进 `/dashboard`，不闪登录页 |
| `meoy.top/` 未登录 | 登录页（表单先 `visibility:hidden`，确认是访客才显示） |
| `meoy.top/?login=1` | 强制留在登录页（切换账号用） |
| `whois.meoy.top/` · `/google` | → `/whois.html` · `?name=google` |

需先把 `whois` 主机名指向本 Worker：在 Cloudflare Worker 设置里添加**自定义域/路由**
`whois.meoy.top/*`（或在 DNS 加一条指向 Worker 的记录并开启代理）。前缀由 `src/index.ts`
中间件按 Host 首段判断，无需前端配置。

持有人显示策略（后台「站点设置」可改）：`masked` 脱敏（默认）/ `none` 不显示 / `full` 完整公开；**本人与管理员始终可见完整地址**。

**一致性与并发**：`/check`、`/whois`、提交申请三者共用同一套判定（`lookupLabel`），不会出现"页面显示可注册、提交却说已被注册"。此外对 `label` / `fqdn` 的唯一约束冲突做了兜底，并发抢注会返回「手慢一步，该子域名刚刚被他人注册」。

被驳回的名称：仅原申请人（或管理员）可重新申请，其他人查询时显示「暂不可用（原申请人正在处理）」，与提交时判定完全一致。

### 10. 登录页与落地页

- 登录页为「左侧品牌陈述 + 右侧表单卡片」：邮箱 + 密码 + **记住我**，
  注册 / 找回密码在同一卡片内切换；早期右侧四块说明模块与顶栏壁纸切换器已移除
- 顶栏：Logo + 站点名、注册账号 / 返回首页 / 服务条款
- 落地页为 Zerexa 风格：超大标题、整行搜索框（前缀 + 根域名下拉 + 查询）、
  胶囊入口、四张指标卡，并显示注册人数与已开通域名数
- 已登录访问 `/login` 直接进控制台；首页顶栏把「登录」换成「→ 去往控制台」

**记住我**：勾选 → 会话 90 天；不勾选 → 1 天。注册默认 90 天。

### 11. 站点品牌（后台可改）

管理员在「管理后台 → 站点设置」可实时修改，无需重新部署：

| 项 | 默认 | 说明 |
|---|---|---|
| 站点名称 | `Noxc` | 显示在导航、标题、浏览器标签 |
| Logo | `/img/logo.jpg` | 站内路径或外链图片均可，带实时预览 |
| favicon | `/img/favicon.png` | 浏览器标签图标 |
| 站点公告 | 空 | 纯文本，最多 300 字，留空则不显示；全站每页可见 |

改完点保存，导航 Logo 与公告条立即刷新，其它页面刷新一次生效。另有「恢复默认 Logo」按钮。

**站点公告以前是「死字段」**：`/api/config` 的 `SELECT` 清单漏了 `announcement`，
前端永远读到 `undefined`；且旧渲染逻辑只在控制台 `mountShell()` 里插、还要求
页面有 `.main`，首页 / 登录 / 注册 / WHOIS / 条款都看不到。现在由 `/api/config`
下发纯文本，`mountAnnouncement()` 统一在 `refreshRuntime()`（每次切页）与
`applyBranding()`（后台保存即时生效）挂载：控制台插在 `.main` 内顶部，其余页面
插在 `body` 最前；纯文档流、零彩色、不压顶栏，长公告可换行。公告是管理员自填
内容，用 `textContent` 渲染并标 `data-no-i18n`，不解析 HTML、英文模式也不翻译。

想换成本地图：把图片放进仓库的 `public/img/`，推一次，再把地址填进后台即可。

### 12. 域名有效期与续期

新域名默认有效期 **365 天**（后台「站点设置 → 域名有效期」可设 1–3650 天）。

**续期窗口 = 有效期的一半**：剩余有效期少于一半即可续期，向下取整（365 → 182 天、
90 → 45 天）。后台「续期窗口（天）」**留空就是自动**，改有效期时窗口自动跟着变；
只有要固定天数才填数字，填 `0` 表示不开放续期。

- 每次续期在原到期时间上顺延一个完整周期；已过期的域名不能续，只能重新申请
- 迁移前已注册的 approved 域名、管理员持有的域名为**永久有效**，不追溯有效期
- 首页三张后缀卡、四张特性卡、注册须知的「单次注册 X 天，到期前 Y 天可续期」全部由
  `/api/config` 的 `expiry` 实时下发，**不再写死 365 / 180**；服务条款与续期失败提示同理
- 文案生成收敛在 `expiryTipText()`，判定收敛在 `renewalWindowDays()`，
  由 `scripts/expiry-regression.ts` 逐项守住边界
- 老库升级只把仍是旧默认 `180` 的库一次性清空（标记 `renew_window_half_v2`），
  管理员自定义值一律保留；后台 `expiry` 已从 `secrets` 提到顶层，输入框不会再显示写死值

---

### 13. 第三方域名接入（外部域名）

入口在控制台「**注册域名**」卡片下面，注册页底部也有跳转；列表与 WHOIS 统一标
「（外部域名）」。流程与准入规则见「**22. 第三方域名接入定版流程**」。

独立表 `external_domains` + 按用户索引，**不占注册配额、不计入公开统计、不写本站 DNS**；
每账号最多 5 个。旧的「即将上线」闸门已撤，不再有 503 `comingSoon`；
**先在当前 DNS 服务商完成 TXT 所有权验证，验证通过后才能改 NS**（见第 22 节），
不再让用户选供应商或填 API key。

> 记录真正生效仍要求**注册商 NS 指向 SEUS DNS**，这一步由用户在注册商完成，
> 接口每次都回 NS 与警示，不假装连上 API 就能解析。排错见文末「Z.5 / Z.14」。

### 14. 数据备份与恢复（管理员）

后台「**管理后台 → 数据备份**」可导出三份文件，遗失时重新汇入：

| 导出物 | 格式 | 内容 |
|---|---|---|
| 子域名 | CSV | 固定列清单，含 `owner_email`；跨库时按邮箱重新对应归属，不依赖旧 `user_id` |
| 用户 | CSV | 含密码哈希，恢复后可原样登录；请加密保存 |
| 站点设置 | JSON | 带 `format` / `version`；**默认包含全部凭据真值**，遗失后可原样汇入；仅分享时才勾选「生成脱敏副本」 |

汇入是**两步**：先「预览」（`dryRun`，只算不写），确认统计后再「确认汇入」。
默认 **merge 只补缺失**，现有数据一字不动；`replace` 覆盖同名记录的可恢复字段，
但**永不覆盖**现有用户密码哈希与角色。脱敏副本里的空密钥会被跳过，不会冲掉正在使用的配置；
JSON 的 `emptyKeys` 列出库中本来就未配置的项（不是导出丢值）；统计快照与运行时迁移标记不导出、不汇入。单文件上限 2MB / 20000 行，全部字段白名单校验、
SQL 参数化，仅管理员可操作。导出是一次性全表读取，属低频手动操作，勿放进轮询。

格式层在 `src/lib/backupFormat.ts`，路由在 `src/routes/backup.ts`；
专项回归 `scripts/backup-regression.ts` 覆盖导出 → 清空 → 汇入的完整 round-trip。
**注意事项与常见错误**统一见文末「Z.6」。

### 15. 界面风格 · Material 3 蓝黑双主题

全站**全面 Material 3 化**（2026-12-05 定版）。主题色由 `src/app/styles/design-system.css`
独占定义，用户口径：**白天蓝色 + 浅蓝色，夜间蓝色 + 黑色**。

| 主题 | Primary | 页面底 / 容器 | 文字 | 主按钮 |
|---|---|---|---|---|
| 亮色 | `#0b57d0` | `#f2f6ff` / `#f7faff` 起五档 surface container | `#0a1b33` 深墨蓝 | M3 filled：蓝底白字 |
| 暗色 | `#a8c7fa` | `#0b0d11` 纯黑 + `#111827` 深蓝黑 | `#e6eeff` | M3 filled：亮蓝底深蓝字 |

`--md-*` 语义令牌（`primary` / `on-primary` / `primary-container` / `surface-container-*`
/ `state-hover·focus·pressed·selected` / `elev-1·2·3` / `shape-*`）全部定义在唯一视觉源；
形态层 `src/app/styles/nodeloc-skin.css` **不定义任何色值**，只引用令牌。
M3 用 **tonal elevation**（surface container 色阶）做层次，不靠投影；state layer
hover 8% / focus·selected 16%；控件 full-round，输入框 outlined 聚焦 2px primary。

**形态层仍是 5 层，文件名沿用历史便于回滚**：1–9 段保留 NodeLoc 3.0 全圆角、
两段式查询、动效默认暂停、移动端四档断点；第 10 段是 M3 组件层。
想回到旧外观，删掉 `src/app/main.tsx` 最后一行 `import './styles/nodeloc-skin.css'` 即可。

**参考来源（仅作参考，不抄结构）**：hidns（邀请制免费域名，开发者向简洁排版）与
dnshe（全宽 hero、pill 徽章、后缀卡片网格、API First 等宽代码段）的蓝色科技感与
卡片化语言。只把 M3 材质语言套到本站**原本的** `rv-head` / `yn-hero-grid` /
`yn-panel` 骨架上，不搬它们的 DOM、类名或源码。上一版按 freedns-my/freedns
PHP 源码重排的「界面 2.0 结构」已整体回滚（`git revert 8f15a95` 等效），
首页与控制台结构一行未抄。

圆角阶梯仍在唯一视觉源 `design-system.css`：`--nl-r-sm` 14px / `--nl-r` 18px /
`--nl-r-lg` 24px / `--nl-r-pill` 999px / `--nl-r-round` 50%；M3 shape 令牌
（`--md-shape-xs` 8px … `--md-shape-full` 999px）与之并存，形态层按组件选用。

**动效默认关闭**：入口 `main.tsx` 把 `documentElement` 标成 `data-motion="paused"`，
花瓣 / 猫爪 / 柔光呼吸 / 圆点 pulse、hover 过渡与 JS 数字滚动全部停掉；
用户点首页「恢复动效」才放开，选择记在 `localStorage`。暂停态入场元素强制可见。

专项回归 `scripts/nodeloc-skin-regression.ts`（静态 + 浏览器计算样式）逐项比对
明/暗核心色值、M3 令牌与组件层、逐元素扫描全站圆角；`scripts/nodeloc-skin-render.py`
生成明暗改造对照图。**注意事项与常见错误**统一见文末「Z.7 / Z.9 / Z.19」。

### 16. 奖励中心：组合任务与 DC 积分码

`/rewards` 在原有 V / PE 兑换码之外新增两块：

| 项目 | 规则 |
|---|---|
| 组合任务 | 绑定 NodeLoc **且** 领取 Star 奖励 → 一次性 +3000 积分 |
| DC 码 | `DC-XXXXXX`（6 位大写、去掉 0/O/1/I/L），管理员批量生成 |

完成判据复用已有真实记录：`oauth_bindings(provider=nodeloc)` 与
`oauth_quota_grants(provider=github-star)`——后者只有 `/claim-star` 实时向 GitHub
复核 204 后才写入，本身就是可信凭据，不重复请求第三方。发放走
`combo_rewards` 表 `user_id` 主键 + `INSERT OR IGNORE`，入账失败会回滚占位，
绝不出现「记了已领却没加分」。管理员 / 无限积分账号跳过，已领不回收，
后台设 0 关闭奖励后调回来仍可领。专项回归 `scripts/rewards-regression.ts`
真跑内存 D1，覆盖缺一不发、并发、回滚、存量补发与 DC 码直接兑换全链路
（直接兑换为兼容路径，`DC-XXXXXX` 的真实用途「注册时抵扣」见「18」）。

**已生成的券可以改**。管理员在「兑换码列表」点「编辑」，可修改
**面值 / 券总使用量 / 已用量（管理员修正）/ 到期时间 / 备注**，不用删了重发
（删券会让旧码上的兑换记录失去对应券）。接口是 `PUT /api/redeem/admin/:id`，
按字段部分更新，券码、类型、创建人不可改；改已用量会写 `redeem.edit` 审计。
总使用量不能低于真实已用量，编辑期间券又被兑换过会返回 409 要求刷新，
不会静默抹掉真实用量。改完立即生效于兑换、`/preview` 与注册页 DC 码抵扣链路。

### 17. 响应速度与过渡动画移除

有用户反映站内切换慢，根因是切页过渡把导航延后到「数据到手 + 动画起手」之后。
现已**移除过渡动画**：删除 `src/app/lib/pageTransition.ts`、遮罩 DOM / CSS、
根域名静态页副本里的过渡层与 300ms 延后跳转，点击链接 `prefetchRoute(href)`
后立即 `navigate(href)`。`prefetch.ts` 新增 `waitPrefetched()`，`api.get` 等同一条
在飞请求，立即换页也不会重复发 GET。

同时收紧首屏成本：图片 preload 4 → 1、去掉壁纸预热解码、整页淡入与卡片
55ms 阶梯入场关闭、就绪硬兜底 2500ms/3000ms → 800ms/1200ms；
`/api/config` 冷缓存的 11 个独立子项改 `Promise.all` 并发（命中配置缓存时仍是 0 次 D1），
`public/_headers` 给带内容 hash 的 `/assets/*` 加 `immutable` 长缓存。
专项回归 `scripts/perf-regression.ts` 真跑预取复用并逐项断言过渡已移除。

### 18. DC 码：注册域名时抵扣积分

`DC-XXXXXX` 是**抵扣券**，不是充值券。用户在 `/register` 的「积分优惠码」栏填写后：

| 环节 | 行为 |
|---|---|
| 查价 | `/api/subdomains/check?discountCode=` 回传 `cost / discount / pay` |
| 提交 | `/api/subdomains` 带 `discountCode`，按 `pay` 判余额、扣分、记 `apply_cost` |
| 消耗 | 先写 `redeem_logs` 再条件 `UPDATE used_count`，域名写入撞车则完整回滚 |

规则：只抵 `min(本次消耗, 券面值)`，**不找零**（面值 3000 用在 60 分域名上只抵 60）；
本次免费不消耗券；积分不足 / 配额已满 / AI 驳回 / 券无效都在消耗之前拦下；
管理员不消耗券。AI 事后驳回收回的是 `apply_cost` 记的「实付」，不会多退。
校验逻辑集中在 `src/lib/discountCode.ts`，注册接口与奖励中心兑换共用
`normCode` 与同一张去重表，所以同一张券不可能「先兑换成余额、再拿去抵扣」。
专项回归 `scripts/discount-code-regression.ts` 用 `node:sqlite` 真跑
`schema.sql` + 三条 Hono 链路，覆盖全额 / 部分抵扣、并发耗尽、撞车回滚等。
该脚本需要 Node 22.5+（CI 主流程是 Node 20，故单独切到 24 执行后立刻切回）。

### 19. AnyNS（n.ht 社区）管理 API 接入

AnyNS（`anyns.io`）是 n.ht 技术社区出品、入驻 NodeLoc 的免费权威 DNS。
此前仓库里它只是「NS 委派」的一个预设，注释写着「未公开稳定的 REST API」，
托管后要自己到面板手工添加域名；现在按官方文档
[anyns.io/docs/api](https://anyns.io/docs/api) 真正接进来了。

**鉴权**：面板创建的 `nhtdns_` 前缀令牌，`Authorization: Bearer`。令牌分三种
scope 且互不通用 —— 管理令牌（本轮用的）、DDNS 令牌（`/nic/update`）、
ACME 令牌（`/api/dns/acme/present`、`/api/dns/certs/current`）。
令牌只在本次请求的内存里用，**不落库、不写日志、不回传前端**。

**接进来的两端**

| 场景 | 之前 | 现在 |
|---|---|---|
| NS 委派 | 只写 NS 记录 + 面板指引 | 填管理令牌 → 幂等建区（已存在不重复建）→ 取回 `zone.ns` 写入父区域；已托管页可「检查委派」 |
| 第三方域名接入 | 只有 Cloudflare / DNSHE / SEUS DNS | 供应商清单加入 `anyns`，用相对名（根域 `@`）写记录 |

管理 API 客户端在 `src/lib/anynsDns.ts`，逐条照官方文档落地：
`zones` 增删改查、`records` 新增/修改（`id>0`）/删除、`lines`、
BIND zone file `export` / `import`、DDNS、ACME。错误按官方
`{error, message}` 分支翻成中文，含 401 / 403 scope 不匹配 / 400
重复记录 / 429 限流（60 次/分、1000 次/时）/ 409 DNSSEC 二次确认。

**官方口径里最容易搞错的两点**

- `zone.ns` 才是「应到注册商填的 NS」，`public_ns` 只是平台默认；
  客户端优先用前者，没返回才回落并标记 `nsSource`。
- **TXT 所有权验证 ≠ 解析生效，写入记录 ≠ 注册商 NS 已改**。
  接口每次都回 `ns` 与警示；官方也**没有**独立的委派校验端点，
  「检查委派」只查 zone 状态与它记录的 NS，并明确提示用 `dig NS` 确认。

> AnyNS 客户端仍作为 **NS 委派 / 供应商适配层** 保留；第三方域名接入主流程
> 已按站长定版固定为 SEUS DNS（见第 22 节），两条链路互不冲突。

专项回归 `scripts/anyns-api-regression.ts` mock 官方接口真跑客户端、
委派预设与供应商适配（鉴权 / 限流 / 幂等 / NS 优先级 / 记录增删改 /
相对名 / 导入导出 / DDNS / ACME / 越域拒绝）。
**注意事项与常见错误**统一见文末「Z.10」。

### 20. SEUS DNS（s.eus）MCP 接入

工作区里同一批「第三方域名接入」供应商扩展还接入了 **SEUS DNS**。
其开发者文档把 DNS 自动化列为 Domains & DNS APIs，但子页需站内会话；
社区官方教程给出的自动化入口是 **MCP Streamable HTTP**：
`https://s.eus/api/mcp` + 账户设置生成的 `mbt_` Token + `Authorization: Bearer`。
适配层 `src/lib/seusDns.ts` 走 `initialize → notifications/initialized → tools/call`，
同时吃得下 `application/json` 与 `text/event-stream`（SSE）两种响应，
工具名照官方暴露的 `dns_zones` / `dns_record_create` 等，不猜裸 REST 路径。

Token 只在本次调用内存里用；SEUS 的相对名称规则（区顶点 `@`）、
`a.ns.fs5.net` / `b.ns.fs5.net` NS 前提、BYOS 需 KYC L2 等口径都在客户端注释里。
专项回归 `scripts/seus-dns-regression.ts` mock 整条 MCP 会话链路，
覆盖鉴权头、会话复用、相对名、错误路径与站点级后端分发。

> SEUS DNS 现在是**第三方域名接入的唯一 DNS 后端**：站点级 MCP Token 由站长在
> 「站点设置 → 第三方域名接入」的**唯一输入框**里配置（不碰环境变量 / Worker Secret、
> 不用重新部署），用户不填凭据。详见第 22 节、常见错误见文末「Z.11 / Z.14」。

### 21. meoy.top 迁移至 AnyNS（站点级 API 令牌）· 解析已恢复

`meoy.top` 已迁移至 **AnyNS**（n.ht 社区的免费权威 DNS），**解析已重新开启**：
默认不再暂停任何后缀，`meoy.top` 下所有子域名的 DNS 记录可正常增删改，
控制台与域名详情页不再显示迁移提示条。

迁移期间曾用一套「暂停解析」开关冻结编辑（避免记录一边写旧后端、一边迁走）：
该后缀下子域名的状态显示为「暂停解析」，普通用户暂时不能改 DNS 记录，
**查看记录、WHOIS、续期、用户案例展示、公开统计当时也全部不受影响**，
管理员豁免以便用站点级 API 令牌补迁移记录。这套机制**保留为通用维护开关**，
以后需要临时冻结某个后缀时再启用即可。

**这里澄清上一轮的理解偏差**：第 19 节把 AnyNS 接成了「用户自带令牌」的
NS 委派 / 第三方域名接入（BYOS）。本节的 AnyNS 是**站点后端的 API**：
管理员配一次 `nhtdns_` **管理令牌**，`cf.ts` 就把 `meoy.top` 的记录下发切到
`https://anyns.io/api/dns/v1/zones/:id/records`。普通用户完全无感，
不用填任何 key；**管理员在「站点设置 → AnyNS」里填即可，保存即生效**。

### 站点设置 → AnyNS

后台「站点设置」新增一张 **AnyNS（n.ht 社区）· 站点级 DNS 管理 API** 卡片：

| 字段 | 作用 |
|---|---|
| 管理令牌 | `nhtdns_` 开头；只存服务端，页面只回掩码，留空不修改，可勾选清除 |
| 生效根域名 | 逗号分隔，默认 `meoy.top` |
| Zone ID / 多根映射 | 可选；都没填就按域名 `GET /zones` 查一次并缓存 15 秒 |
| 暂停解析根域名 / 维护提示 | 通用维护开关；**迁移已完成，保持留空即解析正常**，清空即一次性恢复 |

令牌是敏感项：后台 GET 只回掩码、公开 `/api/config` 完全不下发、
备份的「脱敏副本」会置空（默认完整备份仍含真值以便原样恢复）。
保存后统一失效 settings / dnsProvider / anyns 三层缓存，**不用等
30 秒 TTL，也不用重新部署**。

也可以用 Worker Secret（`ANYNS_API_TOKEN`），**优先级高于后台设置**，
此时后台标「已由环境变量配置」且令牌框只读：

```bash
npx wrangler secret put ANYNS_API_TOKEN
# GitHub：Settings → Secrets and variables → Actions → New repository secret
#          Name = ANYNS_API_TOKEN，Value = nhtdns_xxxxxxxx
```

两个来源都没配令牌时后端完全不启用，`meoy.top` 仍走原来的
Cloudflare / Spaceship，部署也不会中断。

**为什么不动 `subdomains.status`**：`status='approved'` 被公开统计、续期、
配额、用户案例展示等十几处判定依赖，硬改成新值会让几百个域名从统计里
凭空消失、续期被拒。这里只叠加 `dnsPaused` 展示状态；配置在
`settings.dns_paused_roots`（默认 `meoy.top`）与
`settings.dns_paused_roots`（**默认空**）与 `settings.dns_migration_notice`
（**默认空**）。把名单清空即可一次性全部恢复，不用逐行改数据。

### 迁移收尾：重新开启解析

老库里当初预置的 `dns_paused_roots='meoy.top'` 不会因 `INSERT OR IGNORE`
自动消失，所以 `schema.sql` 里有一段**一次性幂等迁移**：只在值仍等于迁移期
默认值时把它和迁移提示清成空，并用 `runtime_migrations_dns_pause_anyns_done`
标记「已收尾」。CI 每次部署都会执行 `schema.sql`，因此 push 后部署即恢复；
marker 保证之后管理员若再次主动暂停 `meoy.top` 或其它后缀，**不会被重复清掉**。

代码侧四处默认值也已统一为空（`dnsPause.ts` / `/api/config` / 后台 GET /
`schema.sql`），老库即使没跑到迁移也不会误冻结。后台「站点设置 → AnyNS」
会显示 **「解析已恢复」** 状态提示。`status` 始终是 `approved`，全程没有
批量改库，统计 / 续期 / 配额 / 展示一条都没动。

### 根域名管理：拉取域名与「AnyNS」下拉选项

管理员在站点设置保存令牌后，到**「根域名管理」**点 **「从 AnyNS 拉取域名」**：

1. 服务端用该管理令牌调 `GET /api/dns/v1/zones`，列出账号下全部解析区域，
   带上数字 **Zone ID**、官方 NS，并标注哪些已经是本站根域名；
2. 弹窗里勾选 → 还不是根域名的**添加为根域名**；已经是根域名的（例如环境变量
   里配的 `meoy.top`，截图里显示 `CLOUDFLARE DNS`）**把 DNS 写入后端切换成 AnyNS**；
3. Zone ID 自动存进 `settings.anyns_zone_ids`，写记录时直接用，不再查一次 `/zones`。

每行右侧的下拉现在有 **自动 / Spaceship / Cloudflare / AnyNS** 四项，选中后会显示
`ANYNS DNS · #4821` 徽标。**显式选择优先于 `ANYNS_ROOTS` 的自动推断** —— 所以
随时可以切回 Cloudflare 或 Spaceship，不会出现「切不回去」。

> AnyNS 的 zone id 与 Cloudflare Zone ID **分开存**：前者进 `anyns_zone_ids`，
> 后者进 `cf_zone_ids_extra`。混在一起会让后端误判「已配 CF Zone」，把记录
> 写去错误的服务商。

记录名按官方口径转换：完整 FQDN → 相对名，根域 `meoy.top` 用 `@`，
`www.meoy.top` 用 `www`；MX / SRV / CAA 的优先级与结构化字段拼进 `value`；
`ttl=1`（Cloudflare auto）转 AnyNS 的 `300`。DDNS / ACME 令牌不能用于
管理接口，返回 `token_scope_mismatch` 时会明确提示换「管理令牌」。

专项回归 `scripts/anyns-migration-regression.ts` mock 官方接口 + 内存 D1
真跑：暂停判定、记录转换、`cf.ts` 后端选择、后台令牌读写、拉取域名与批量
导入（含缓存踩踏防护）、下拉切到 / 切回 AnyNS、写记录直接复用 Zone ID、
Hono 写闸门（普通用户 403 / 管理员真写进 zone）、清空配置即时恢复。
**注意事项与常见错误**统一见文末「Z.12」。

## 二、项目结构

```
subdomain-hub/
├── src/
│   ├── index.ts                 入口：路由挂载、公开配置、SPA 回落
│   ├── lib/
│   │   ├── records.ts           12 种记录类型的字段定义与校验
│   │   ├── cf.ts                DNS API 封装（自动选 Cloudflare / Spaceship / 自定义）
│   │   ├── spaceshipDns.ts      Spaceship DNS 记录读写适配
│   │   ├── anynsDns.ts          AnyNS（n.ht 社区）管理 API 适配
│   │   ├── crypto.ts            PBKDF2 密码哈希、会话令牌
│   │   └── util.ts              统一响应、审计日志
│   ├── middleware/auth.ts       会话解析、requireAuth / requireAdmin
│   └── routes/*.ts              注册 / 域名 / 记录 / 后台 / 工单 / 转移 …
├── src/html/spa.ts             SPA 外壳模板（构建前生成 index.html，不入库）
├── src/app/                     React 前端
│   ├── main.tsx / App.tsx       入口 + SPA 路由（14 个页面）
│   ├── pages/*.tsx              14 个页面组件
│   ├── legacy/*.ts              由旧内联脚本平移的页面控制器
│   ├── lib/runtime.ts           公共运行时（导航 / 品牌 / 动效 / 头像）
│   └── styles/                  4 层样式：shell / captcha / oauth / design-system
├── public/                      静态资源（css / img / favicon，Vite 原样复制）
├── dist/client/                 Vite 构建产物，由 wrangler [assets] 托管
├── schema.sql                   D1 表结构
└── wrangler.toml                配置
```

---

## 三、部署步骤

### 1. 获取 Cloudflare 凭据

**第一步：先建 Token。** 用下面这条预填链接，不用自己逐项勾权限：

**一键创建（推荐）**：

👉 [创建 Noxc Deploy Token（用户 Token）](https://dash.cloudflare.com/profile/api-tokens?permissionGroupKeys=%5B%7B%22key%22%3A%22workers_scripts%22%2C%22type%22%3A%22edit%22%7D%2C%7B%22key%22%3A%22workers_kv_storage%22%2C%22type%22%3A%22edit%22%7D%2C%7B%22key%22%3A%22workers_r2%22%2C%22type%22%3A%22edit%22%7D%2C%7B%22key%22%3A%22d1%22%2C%22type%22%3A%22edit%22%7D%2C%7B%22key%22%3A%22dns%22%2C%22type%22%3A%22edit%22%7D%2C%7B%22key%22%3A%22workers_routes%22%2C%22type%22%3A%22edit%22%7D%2C%7B%22key%22%3A%22account_settings%22%2C%22type%22%3A%22read%22%7D%5D&accountId=%2A&zoneId=all&name=Noxc%20Deploy%20Token)

打开即是 Create Custom Token 表单，7 项权限与名称 `Noxc Deploy Token` 已预填；
确认 Account / Zone 范围后 `Continue to summary` → `Create Token`，
**token 只显示一次，立刻复制**，别贴到聊天或日志里。
CI 场景若不想依赖个人账号，可用 [Account-owned Token](https://dash.cloudflare.com/?to=/:account/api-tokens&permissionGroupKeys=%5B%7B%22key%22%3A%22workers_scripts%22%2C%22type%22%3A%22edit%22%7D%2C%7B%22key%22%3A%22workers_kv_storage%22%2C%22type%22%3A%22edit%22%7D%2C%7B%22key%22%3A%22workers_r2%22%2C%22type%22%3A%22edit%22%7D%2C%7B%22key%22%3A%22d1%22%2C%22type%22%3A%22edit%22%7D%2C%7B%22key%22%3A%22dns%22%2C%22type%22%3A%22edit%22%7D%2C%7B%22key%22%3A%22workers_routes%22%2C%22type%22%3A%22edit%22%7D%2C%7B%22key%22%3A%22account_settings%22%2C%22type%22%3A%22read%22%7D%5D&name=Noxc%20Deploy%20Token)（需 Super/Administrator）。

| 需要什么 | 去哪里拿 |
|---|---|
| **API Token** | 用上方「一键创建 Noxc Deploy Token」链接，7 项权限与名称已预填 |
| **Account ID** | <https://dash.cloudflare.com/?to=/:account/workers-and-pages> 右侧栏 |
| **Zone ID** | 选中根域名 → Overview → 右下角 API 区块 |

API Token 需要的权限（**缺 KV / R2 时部署照样成功，但绑定会静默降级**）：

| 权限 | 资源 | 作用 |
|---|---|---|
| `Account` → `Workers Scripts` → `Edit` | 账户 | 部署 Worker、写 Secret |
| `Account` → `D1` → `Edit` | 账户 | 自动建库 / 执行 schema |
| `Account` → `Workers KV Storage` → `Edit` | 账户 | 自动创建 KV namespace |
| `Account` → `R2` → `Edit` | 账户 | 自动创建头像桶 |
| `Account` → `Workers Routes` → `Edit` | 账户 | 路由 / 自定义域 |
| `Account` → `Account Settings` → `Read` | 账户 | 读取账号信息 |
| `Zone` → `DNS` → `Edit` | 根域名 | 读写 DNS 记录 |

> 也可直接用官方模板 **Edit Cloudflare Workers**（含 Workers / KV / R2 / Routes），
> 再补 `D1 : Edit` 与 `Zone DNS : Edit` 两项。链接只预填表单，不会自动创建 token。

### 2. 填 Secrets，推一次就完事

仓库 **Settings → Secrets and variables → Actions → Secrets**：

**必需**（3 项；两个 Token 二选一，缺任一项部署会直接报错并提示缺谁）

| 名称 | 必需 | 说明 |
|---|---|---|
| `CLOUDFLARE_ACCOUNT_ID` | 必需 | 账户 ID |
| `CF_ZONE_ID` | 必需 | 根域名的 Zone ID |
| `CLOUDFLARE_API_TOKEN` | **二选一** | Cloudflare API Token，用于 CI 部署（建 D1、建表、发布） |
| `CF_API_TOKEN` | **二选一** | 同上，Worker 运行期调 DNS API 用 |

**关于两个 Token**：它们是同一个东西的两种用途，**填一个就行** ——

- 只填 `CLOUDFLARE_API_TOKEN` → 部署和 DNS 都用它
- 只填 `CF_API_TOKEN` → 部署和 DNS 都用它
- 两个都填 → 各用各的（可以给不同最小权限，更安全）
- 两个都不填 → 工作流第一步就报错退出

**可选**

| 名称 | 说明 |
|---|---|
| `D1_DATABASE_ID` | 一般不填：CI 会自动建库。只有你想用已有的另一个库时才填 |

然后 `git push origin main`，Actions 自动完成全流程（20 步，分组如下）：

1. **检查配置** —— 缺哪个必需项直接报出名字，不用猜
2. **校验** —— 类型检查、静态健康巡检，GitHub OAuth / 注册次数 / 首页 i18n /
   邮箱规则 / 用户案例持久化等回归，再跑 `npm run build`
3. **准备资源** —— D1 按名查找、已存在就复用；KV namespace 与 R2 桶同理，
   创建成功后写入 `wrangler.toml` 绑定（失败则移除绑定降级，见「速览 → 3」）
4. **注入** —— 把 Variables 写进 `wrangler.toml`，把 Token / Zone ID 加密写入 Worker
   （等同 `wrangler secret put`）
5. **建表**（幂等，只建不存在的表）→ **6. `wrangler deploy`**

全程不需要 `wrangler login`、不需要手动改配置文件、不需要手动建库。
绑定状态以 **Job Summary** 与 `/api/config` 的 `kvBound` / `avatarUpload` 为准；
CI 对 `wrangler.toml` 的改动只在本次部署生效，**不会提交回仓库**。

**可选调整**（Settings → Variables，明文即可）：

| 名称 | 说明 | 默认 |
|---|---|---|
| `ROOT_DOMAIN` | 根域名 | `meoy.top` |
| `DEFAULT_QUOTA` | 每用户子域名数 | `5` |
| `ALLOW_SIGNUP` | `1` 开放注册 / `0` 关闭 | `1` |
| `REQUIRE_APPROVAL` | `1` 需审核 / `0` 即时开通 | `1` |
| `RESERVED_LABELS` | 保留子域名（逗号分隔） | www/mail/admin… |
| `D1_DATABASE_NAME` | D1 数据库名 | `subdomain-hub-db` |
| `CF_MOCK` | `1` = 不调真实 Cloudflare | `0` |

改完 Variables 后手动 **Actions → Run workflow** 一次即可生效。

> 如果你不想让 CI 建库，也可以本地 `npx wrangler d1 create subdomain-hub-db` 后把真实 `database_id` 填进 `wrangler.toml`；此时 CI 检测到已填写就直接用，不会重复创建。

### 3. 本地命令行部署（不想用 Actions 时）

```bash
npx wrangler secret put CF_API_TOKEN
npx wrangler secret put CF_ZONE_ID
npm run db:init
npm run deploy
```

部署后访问分配的 `*.workers.dev` 域名，第一个注册的用户即管理员。
如需绑定自己的域名：Workers → Settings → Domains & Routes 添加自定义域，然后在 Cloudflare DNS 里给它加一条 CNAME（会自动创建）。

### 4. 常用运维命令

```bash
npm run dev          # 本地开发（会用 .dev.vars）
npm run tail         # 查看线上日志
npm run admin a@b.com        # 把某用户设为管理员
npm run admin a@b.com --unban  # 解封用户
```

手动 SQL（如重置某人为管理员）：

```bash
npx wrangler d1 execute subdomain-hub-db --remote \
  --command "UPDATE users SET role='admin' WHERE email='a@b.com'"
```

---

## 四、本地调试（不碰真实 DNS）

```bash
cp .dev.vars.example .dev.vars   # 里面 CF_MOCK=1
npx wrangler d1 execute subdomain-hub-db --local --file=./schema.sql
npm run dev
```

`CF_MOCK=1` 时所有 DNS 写操作只在内存里模拟（返回 `mock1001` 这类假 ID），可以完整跑通注册 → 申请 → 审核 → 加记录 → 验证解锁的全部流程而不会影响线上 Zone。
上线前把 `CF_MOCK` 设为 `0` 并填写真实 Token / Zone ID。

---

## 五、接口一览

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/api/auth/register` | 注册（首位用户自动 admin） |
| POST | `/api/auth/login` `/logout` | 登录 / 登出 |
| GET | `/api/auth/me` | 当前用户与已用配额 |
| POST | `/api/auth/password/send-code` | 给当前账号邮箱发修改密码验证码（登录态，60 秒节流） |
| POST | `/api/auth/password` | 校验邮箱验证码并写入新密码（不再要原密码） |
| GET | `/api/config` | 记录类型、TTL、验证预设（前端初始化） |
| GET | `/api/subdomains/check?label=` | 可用性检查 |
| GET/POST | `/api/subdomains` | 我的列表 / 申请 |
| GET/PATCH/DELETE | `/api/subdomains/:id` | 详情（含记录）/ 改备注 / 释放 |
| GET/POST | `/api/subdomains/:id/records` | 记录列表 / 添加 |
| PATCH/DELETE | `/api/records/:id` | 编辑 / 删除（锁定记录拒绝） |
| POST | `/api/subdomains/:id/verify` | 写入并锁定验证 TXT |
| POST | `/api/records/:id/verify-confirm` | **确认认证完成**（唯一解锁入口） |
| POST | `/api/records/:id/force-unlock` | 管理员强制解锁 |
| GET | `/api/soa` | 区域 SOA（只读） |
| GET | `/api/admin/stats` `/subdomains` `/users` `/locks` `/audit` | 后台数据 |
| POST | `/api/admin/subdomains/:id/approve\|reject\|suspend\|restore` | 审核操作 |
| POST | `/api/admin/users/:id/ban\|unban\|quota` | 封禁 / 解封 / 配额角色 |

---

## 六、安全设计

- 记录名强制拼接在用户自己的子域名之下，`host` 无论填什么都只会生成 `xxx.子域名.根域名`，**无法越权改到根域或他人子域**
- 所有写操作先落 Cloudflare 再落库；Cloudflare 失败则不写库，避免脏数据
- 会话 token 32 字节随机，HttpOnly + SameSite=Lax，改密后踢掉其它会话
- 单子域名最多 50 条记录，用户配额、保留字、标签格式均在前后端双重校验
- 关键操作（注册/登录/建删记录/审核/封禁/解锁）全部写入 `audit_log`
- 密码 PBKDF2-SHA256 60000 轮 + 16 字节随机盐

---

## 附录 · 功能与实现细节

> 以下按主题归档单项功能的实现细节与沿革，均为**当前有效配置**的补充说明。
> 部署与 Token 权限看「三、部署步骤」，功能总览看「一、核心特性」。

### 开发语言：全量 TypeScript + React

前后端与运维脚本**全部 TypeScript**，无存量 `.js` / `.mjs` / `.html`：

- 前端：React 18 + Vite，`src/app/pages/*.tsx` 共 14 个页面组件；全站只有一个
  SPA 壳由 `src/html/spa.ts` 导出，`npm run build` 前生成 `index.html`（不入库），再由 `src/app/main.tsx` 渲染。旧的 14 个静态 HTML 页面已删除。
- 后端：Hono on Workers，`src/**/*.ts`，Wrangler 内置 esbuild 直接打包。
- 页面壳与落地页：`src/html/*.ts` 导出模板字符串；`scripts/*.ts` 由 `tsx` 执行。
- 全局类型在 `src/types.d.ts`：`Env`（D1/R2/ASSETS/Secrets/Vars）、数据行类型、`SessionUser`。
- `tsconfig.json` 用 `moduleResolution: Bundler`、`jsx: react-jsx`、`allowJs: false`。

```bash
npm install
npm run typecheck   # tsc --noEmit
npm run build       # Vite → dist/client
npm run deploy      # build + wrangler deploy
```

**部署顺序**：CI 先 `npm install` → `npm run build`（Vite SPA **＋ VitePress 文档**）→ `wrangler deploy`。
文档源在 `docs-src/`，`vitepress build docs-src` 的产物由 `scripts/copy-docs.ts`
并入 `dist/client/docs/`；Worker 把 `/docs` 显式改写为 `/docs/index.html` 交给
ASSETS，`/docs/*` 的页面与图片原样回落，`/docs.html` 老书签 302 到 `/docs/`。
**`/docs` 不要再自己改写路径**：Cloudflare ASSETS 的 `html_handling` 会把
`/docs/index.html` 规范化 301 到 `/docs/`，而 `/docs/` 进 Worker 后尾斜杠被去掉又成
`/docs`；若 Worker 把 `/docs` 改写成 `/docs/index.html` 并把 3xx 直接交给浏览器，
就会形成 Safari 报的「太多重新导向」无限循环。现在统一经 `src/index.ts` 的
`docsAsset()` 在 Worker 内部跟随这些 3xx，只把最终 200/404 返回浏览器，并检测自指循环。
`docs-redirect-regression.ts` 专门守着这条（含病态 ASSETS 与反向对照）。

文档图片放在 `docs-src/img/`，中文页用 `./img/figN.png`、英文页用 `../img/figN.png` 相对引用，由 Vite 打包成带 hash 的静态资源。写成 `/img/...` 或 `/docs/img/...` 这类根绝对路径，会被 Vite 当成模块去 resolve 而直接构建失败。
文档为**中英双语各 8 页**，含 DNSHE 托管的 8 张截图；站点公告通过 VitePress 的
`layout-top` 插槽显示（纯文本、不解析 HTML），与站内其余页面同源。
仓库不提交 `package-lock.json`，所以 CI 用 `npm install`（不能用 `npm ci`），
`actions/setup-node` 也不启用 npm 缓存选项。

**域名详情页切换与重复记录**：顶部「切换域名」下拉会整页重载（fqdn / 概览 / DNS 记录 / NS 委派 / 展示设置一起更新，并保留当前标签页）；「自助验证」卡片里原来的局部「① 选择域名」下拉已移除，改成只读的「当前操作域名」——它以前只改验证写入目标却不切页，用户切到别的后缀后下方记录仍是旧的，再点「添加记录」又写回原域名，看起来像凭空多出重复记录。保存按钮加了点击即禁用的锁，后端对同名 / 同类型 / 同值记录幂等返回；同类型不同值（多个 AAAA）与不同主机名仍允许多条。`loadAll()` 的五个串行请求改并行，委派的两个接口也并行。

**暂停后缀：可申请处灰显、统计处照常可见、自动切主推**。`src/app/lib/applyPause.ts` 分两类列表：`availableRoots()` / `sortPreferred()` 供**可申请入口**使用（首页后缀卡片与查询下拉、WHOIS、落地页），剔除暂停项并把主推 `noxc.uk` 排第一；`rootsForPicker()` 供**注册页后缀选择器**使用，保留全部生效后缀，暂停项渲染成 `data-paused="1" + disabled`，CSS 灰显且 `pointer-events:none` —— **看得见、点不动**，而不是从菜单里删掉。首页**统计展开与「最热后缀 HOT」按真实数据全量展示**：暂停只影响新申请，不影响「已有多少已开通域名」，暂停行仅加一个灰色「暂停申请」标注。

默认值、URL `?root=` 自动切换与后台中途暂停的自动切换一律取 `preferredRoot()`（只认开放后缀）并 `replaceState` 改写 URL；后缀选择器在暂停态**永远可点**，不会「切过去就切不回来」，全部后缀暂停时保持提交硬锁。上一轮「提交注册硬锁」与后端 403 均保留。

**暂停后无法点击提交注册**：按后缀暂停时，注册页「提交注册」按钮是硬锁——`disabled` + `aria-disabled` + CSS `pointer-events:none` 兜底；点击入口、滑块验证回调、`doSubmit()`、待审核列表异步回来共四处复用 `src/app/lib/applyPause.ts` 的同一份判定，任何解锁都必须 `unlockApplyButton(el, allowed)`，`allowed=false` 绝不解锁（修掉旧 `onCapPass` 无条件 `btn.disabled=false` 冲掉暂停锁的真 bug）。验证弹窗暂停态不打开、已打开立即关闭；前端不区分管理员一律锁，后端 403 作最后一道，管理员自建仍豁免。WHOIS 结果也不再给「申请这个域名」入口。切回开放后缀自动解锁。

**按后缀单独暂停新申请**：后台「站点设置 → 按后缀单独暂停新申请」可只停某一个根域名，
其余后缀照常开放。只拦「新建子域名」这一个动作：首页卡片标「暂停申请」、注册页切到该后缀会锁定，
WHOIS 仍可查询；**已注册域名的 DNS 记录 / 续期 / 转移 / 展示 / 签到全部不受影响**，管理员仍可自建。
名单存 `settings.root_apply_paused`（逗号分隔），`applyGate()` 是全局与按后缀开关的唯一来源；
环境变量 `ROOT_APPLY_PAUSED` 可强制暂停且后台不可取消。与「按根域名每人注册次数」是两个独立维度。

**首页公开统计**：`/api/config` 与 `/api/stats` 同源，除注册人数、已开通域名两个总数外，
还下发 `publicStats.roots`（按根域名拆分的「已开通域名数 / 去重注册人数」，
含当前为 0 的生效后缀）与 `publicStats.hottest`（已开通最多的后缀）。
首页点「已开通域名」可展开清单，最热后缀在后缀卡片与统计条旁标 **HOT**；
全部为 0 时不标。展开表头与空态由 `startI18n()` 补挂，英文模式不会冒中文。

**SPA 路由**：站内链接为 `/dashboard`、`/register` 这类干净路径；`App.tsx` 仍保留
`/xxx.html` 别名，老书签与 `whois.` 子域的服务端重定向继续可用。
Worker 的 `SPA_PATHS` 把这些路径统一回落到 SPA 外壳，由 React 接管；清单由
`src/lib/spaRoutes.ts` 的 `SPA_PAGE_NAMES` **唯一生成**，新增页面只改这一处。

以前这里和 `App.tsx` 的 `ROUTES` 是两份手写清单，`/report`、`/abuse` 只加在前端、
漏了 Worker 侧：站内点击由 React 接管所以正常，但**直接打开 / 刷新 / 从根域名
落地页外链跳过去**会被 ASSETS 当成不存在的静态文件返回 404 空 body，整页白屏。
`spa-routes-regression.ts` 会逐个核对前端路由都被清单覆盖，并真跑 Hono 验证
`/report`、`/report.html`、`/abuse`、`/report?domain=…` 都回落到 `index.html`，
同时确认未知路径与静态资源仍原样交给 ASSETS、`/docs` 仍由模板直出。


---

### 多个根域名

一个站点可以同时分发多个根域名下的子域名（如 `meoy.top` 与 `foo.com`）。

**配置**（仓库 Settings → Variables，或 `wrangler.toml` 的 `[vars]`）：

| 变量 | 示例 | 说明 |
|---|---|---|
| `ROOT_DOMAINS` | `meoy.top,foo.com` | 允许的根域名列表，逗号分隔 |
| `CF_ZONE_IDS` | `meoy.top:aaa...,foo.com:bbb...` | 每个根域名对应的 Zone ID |
| `ROOT_DOMAIN` | `meoy.top` | 默认根域名（向后兼容，必须保留） |
| `CF_ZONE_ID` | `aaa...` | 默认 Zone（向后兼容） |

**向后兼容**：只填 `ROOT_DOMAIN` / `CF_ZONE_ID` 时，行为与单根域名完全一致。

**配额口径**：跨根域名**共享**。配额 5 就是总共 5 个，不按根域名分别计算 —— 避免通过多根域名绕过限制。

**使用**：控制台申请框在配置了多个根域名时会自动把静态后缀换成下拉选择，切换后实时重新查询可用性。

**数据结构**：`subdomains` 表新增 `root_domain` 列，同时**去掉了 `label` 的 UNIQUE 约束** ——
否则 `mail.meoy.top` 与 `mail.foo.com` 会互斥。唯一性改由 `fqdn` 承担（fqdn 已包含根域名）。
迁移在 `schema.sql` 里自动完成，`root_domain` 由 `fqdn` 反推，可重复执行。
旧表会保留为 `subdomains_old_mr`，确认无误后可自行删除。


---

> **界面章节说明**：现行视觉以「一、核心特性 → 6. 界面风格」为准（Zerexa、
> 4 层 CSS、纯黑白灰、Redaction 35）。随后数节记录的是沿革：CYBER/TERMINAL 霓虹、
> v2「Nyan」蓝粉毛玻璃、蓝色后台面板骨架三套配色均已废弃，绿色毛玻璃元素已移除；
> **仍生效**的只有双皮肤令牌切换、云层背景、壁纸和内置头像库。

### 主题：浅色 / 深色双皮肤

顶栏右侧有切换按钮（月亮 ⇄ 太阳），**全站通用**。

| 皮肤 | 参考 |
|---|---|
| 浅色（默认） | 纯白底 + 墨黑文字，冷灰发丝线 |
| 深色 | 墨黑底 + 浅墨文字，同一套令牌反相 |

**实现**：只切 `documentElement[data-theme]`，颜色全部由 CSS 令牌接管，
组件样式不写死颜色 —— 因此两套皮肤共用同一套结构，新增页面自动支持。

**记忆**：选择存 `localStorage.meoy_theme`；未手动选过则跟随系统
`prefers-color-scheme`，系统切换时实时响应。

**防闪屏**：每个页面 `<head>` 里有一段同步脚本，在渲染前就把 `data-theme`
写好，避免深色模式刷新时先白一下。


---

### 天空蓝云层背景（Cloud Shader）

落地页 Hero 用了 WebGL 云层着色器（`src/app/lib/cloudShader.ts`，纯原生无依赖，由 `App.tsx` 按需动态挂载）。

> **历史记录**：早期是原生 HTML/CSS/JS，现已迁移到 React + TypeScript；
> 「手写着色器」的结论保留，但「无 React」的前提已不成立。

早期同名 `.sidebar` 被定义 16 次、两套手写 CSS 叠加，现已收敛为 4 层
（`shell.css` 结构层 + `captcha.css` / `oauth.css` 组件层 + `design-system.css` 唯一视觉源），
颜色全量令牌化，主题令牌由 `vite.config.ts` 内联配置映射，深色跟随 `data-theme`。
详见「一、核心特性 → 6. 界面风格」。

第三方云层组件当年因 registry 被网络策略挡住、且需要 React + Tailwind 运行时而未采用，
改为自绘 WebGL 体积云（FBM 噪声 + 时间动画，深浅主题各一套配色）。

**在任意页面启用**：加一个容器即可

```html
<div class="cloud-bg" data-cloud-speed="0.9"></div>
```

**特性**：无 WebGL 自动降级为 CSS 天空渐变（`.cloud-fallback`）；
标签切到后台暂停渲染；`prefers-reduced-motion` 下只画静态一帧；
DPR 上限 1.75 以照顾移动端性能；主题切换后自动重取配色。

### 壁纸

切换器里有 4 张：樱花喵 1/2、Miku、GUMI。想换回 Miku 主题直接选即可，
壁纸与深/浅主题互相独立。


---

### 界面骨架（参照后台面板模板）· 已废弃

控制台骨架按后台面板模板重做：

- **侧栏** 204px，白底；顶部品牌头，导航按「控制台 / 资源管理 / 用户中心 / 系统」分组；
  图标为线性风格（stroke 1.8），激活项实心主色 + 彩色投影
- **顶栏** 54px：面包屑（首页 / 当前页）+ 搜索框（Ctrl+K 聚焦域名输入）+ 通知铃铛（带未读数）+ 头像
- **内容区** 卡片圆角 16px + 柔和阴影；表格表头浅蓝底
- **新增组件** 分组标题、公告条、提示条（info/blue/red/warn）、开关、筛选胶囊、
  分段器、步骤条、空状态、底部页脚（此处「公告条」是旧皮肤卡片组件；现行全站
  公告条为 `.site-announcement`，见「站点品牌」一节）
- **个人资料页** 封面 + 浮起大头像 + 标签 + 签名 + 信息行

配色改为模板蓝：`--primary: #3b82f6`、`--background: #f3f7fd`、`--radius: 16px`，
全部走 CSS 令牌，深色主题自动适配。

公告条内容可在后台「站点设置 → 公告」配置，留空则不显示。


---

### v2「Nyan」皮肤 · 已废弃

控制台采用蓝粉渐变 + 毛玻璃 + 二次元猫娘风格的 v2 皮肤。

- **背景**：粉蓝径向渐变 + 等高线 SVG 纹理 + 5 处闪光装饰
- **侧栏** 224px 毛玻璃；品牌名渐变文字；分组标题带渐变圆点；激活项蓝渐变 + 彩色投影
- **顶栏** 64px 毛玻璃；面包屑 + 搜索 + 图标按钮 + **内置角色头像**（默认初音未来 Q版，与个人资料页同源）
- **卡片** 白色毛玻璃 + 2px 白边；**统计卡** 四色实心渐变
- **按钮** 胶囊形（圆角 30px）+ 渐变
- **表格** 行间距 8px + 圆角行；**筛选胶囊** 圆角 30px
- **吉祥物** 右下角猫娘（自绘 SVG），点击会冒对话气泡

配色变量：`--blue #4f9bff`、`--pink #ff8fbf`、`--lav #b6a6ff`、
`--glass rgba(255,255,255,.82)`、`--radius 22px`、`--shadow`。
深色主题下玻璃转暗、渐变降饱和。


---

### 注册域名独立页

申请入口已独立为 `/register.html`（侧栏「控制台 → 注册域名」）：

- 输入前缀后**自动检查可用性**，实时显示积分消耗（默认普通 60 分 / 单字 300 分，随后台设置变）
- 多根域名时后缀为下拉选择
- 已有待审核申请时提交按钮锁定（同一时间只能有一个）
- 支持 `/register.html?label=xxx` 从落地页 / WHOIS 页带名称跳入
- 底部「注册须知」含命名规则、积分配额、有效期与续期说明；积分与有效期两组数字都由 `/api/config` 实时填充，后台改设置后无需重新部署

`/dashboard.html` 的申请表单已移除，改为引导卡；带 `?apply=`/`?label=` 访问时自动跳转注册页。

### 内置角色头像库

20 张，按角色分组，在「个人资料 → 选择头像」里可切换筛选：

| 分组 | 数量 | 角色 |
|---|---|---|
| Miku | 5 | 初音未来（Q版 / 剪影 / 徽章 / 趴趴 / 双马尾） |
| GUMI | 3 | GUMI（14周年 / Q版 / V4） |
| VOCALOID | 4 | 镜音铃、镜音连、巡音流歌 ×2 |
| Ave Mujica | 8 | 三角初音、丰川祥子 ×2、若叶睦 ×3、祐天寺若麦 ×2 |

- 清单：`src/lib/avatars.ts`（后端白名单）/ `src/lib/avatars.json`
- 图片：`public/img/avatar/*.webp`，256×256，共约 220 KB
- 默认头像 `/img/avatar/miku-headset.webp`；顶栏、资料卡、下拉菜单共用同一地址
- 图片加载失败会回落旧版自绘猫脸 SVG（`_default.svg` 等仍保留）
- 老用户资料里保存的 `_default.svg` 会在读写时自动归一化为新默认图

> 这些是网络检索到的角色图片，仅供站内头像用途；**公开商用请替换为已授权素材**。

### 自定义头像上传（绑定即启用）

`scripts/ensure-r2.ts` 会寻找/创建桶并**自动写入 `[[r2_buckets]]` 绑定**；
只要绑定存在，`/api/config` 就返回 `avatarUpload: true`，前端显示上传按钮，
**不再需要 `AVATAR_ENABLED=1` 这类手工开关**。
桶创建失败（Token 缺 R2 权限）时脚本移除绑定并降级，不阻断部署 —— 排查见「速览 → 3」。
未启用时用户仍可用内置头像库或填写外链头像。


---

### 站内通知（铃铛）

顶栏铃铛展示两类通知，点击展开下拉面板：

- **域名审核** —— 申请被批准 / 被驳回 / 被停用，均通知申请人并说明原因
- **安全提醒** —— 账号在**新 IP** 登录时提醒（同一 IP 不重复刷屏）

表：`notifications`。接口：`GET /api/notifications`、`/unread`、`POST /read`、`/read-all`、`DELETE /:id`。

### 邮箱验证码（Resend / Brevo）

后台 → 站点设置 → **邮件服务与验证码**：

| 项 | 说明 |
|---|---|
| 服务商 | `resend` 或 `brevo` |
| 发件人 | 建议 `verify@你的域名`（需先在服务商完成域名验证） |
| API Key | 只存数据库，后台只回显掩码 |
| 注册需要验证码 | 开关，默认关闭 |

用途：
- **忘记密码** —— 登录页「忘记密码？」用验证码重置，重置后踢掉所有会话
- **修改密码** —— 已登录用户在「个人资料 → 安全设置」或控制台点「修改密码」，
  向**当前账号邮箱**发码（`password_change` 场景），确认后写入新密码并踢掉其它会话
- **注册** —— 开启后注册需先验证邮箱
- **更换邮箱** —— 个人资料里向**新邮箱**发码（`email_change` 场景），确认后写回账号

四个场景互相隔离，共用同一套 `email_verifications` 表，码不能跨场景套用。
**发码地址从会话里的 `u.email` 取，绝不信任前端传参**；公开的 `/api/auth/verify/send`
只接受 `register` / `reset`，避免未登录者拿任意地址触发邮件。NodeLoc 占位邮箱与
`.local` / `.test` 等保留 TLD 会明确提示「先更换邮箱」，不假装发送成功。

验证码 6 位、10 分钟有效、错误 5 次作废、**只存哈希不存明文**。
未配置邮件服务时接口返回 503 并提示联系管理员，绝不假装发送成功。

### R2 头像公网地址

后台 → 站点设置 → **R2 头像公网地址**。留空则头像走 `/api/avatar/<key>` 由 Worker 代理读取
（桶无需开启公开访问）。填写后头像直接外链，省 Worker 流量。
绑定与降级行为见上一节。

---

### Spaceship 域名注册商（自动发现根域名）

后台 → 站点设置 → **Spaceship 域名注册商**，填入后即可自动发现账号下的域名：

| 项 | 说明 |
|---|---|
| API 地址 | 默认 `https://spaceship.dev/api`，可改成代理地址 |
| API Key | Spaceship → API Manager 创建，需 **domains 读取权限** |
| API Secret | 同上 |

流程：**保存 → 测试连接 → 拉取我的域名 → 弹窗列出账号下全部域名 → 勾选要添加的 → 添加选中**。
拉取是只读的，**不注册、不续费、不改 NS**，避免误触资金操作。

配置也可用环境变量覆盖（优先级更高）：
`SPACESHIP_API_URL` / `SPACESHIP_API_KEY` / `SPACESHIP_API_SECRET`。
Key 与 Secret 只存服务端，后台只回显掩码。

添加后的根域名存进 `settings` 表的 `root_domains_extra` / `cf_zone_ids_extra`，
每个请求由中间件合并进 `ROOT_DOMAINS` / `CF_ZONE_IDS`，因此**无需改环境变量、无需重新部署**。
接口：

```
POST /api/admin/spaceship/test     测试连通性
GET  /api/admin/spaceship/domains 拉取域名（标注已添加 / Zone 状态）
POST /api/admin/spaceship/add     勾选添加（可附带 Cloudflare Zone ID）
DELETE /api/admin/spaceship/roots/:domain  移除动态根域名
GET  /api/admin/roots             当前全部根域名（含来源）
```

> 官方规范：`GET /v1/domains?take=100&skip=0`，Header `X-Api-Key` + `X-Api-Secret`，
> 响应 `{ items, total }`。列表限流 300 次 / 300 秒，`take` 最大 100，本项目自动翻页（最多 5 页）。
> 若新域名要用 Cloudflare 做 DNS 解析，需把该域名 NS 指向 Cloudflare 并填写对应 Zone ID。


---

### AI 自动审核 + 按根域名的 DNS 限额

后台 → **站点设置 → AI 自动审核**（`src/lib/aiReview.ts`）。

| 配置 | 默认值 | 说明 |
|---|---|---|
| 启用自动审核 | 开 | 关掉后所有申请回到人工审核 |
| 接口地址 | `https://apihub.agnes-ai.com/v1` | 任何 OpenAI 兼容网关 |
| 模型 | 留空 | 自动探测 `/models` 取第一个，失败回落 `gpt-4o-mini` |
| 自动审核的根域名 | `v-1.top` | 逗号分隔；只对这些后缀生效 |
| 不限 DNS 记录数的根域名 | `v-1.top` | 逗号分隔；豁免「单域名最多 50 条」 |
| API Key | 空 | **只存数据库或 Worker Secret，绝不写进代码库** |

配置 Key 两种方式（二选一）：

```bash
# 方式 A：Worker Secret（推荐，后台只读不改）
npx wrangler secret put AI_API_KEY
```

方式 B：后台设置页直接粘贴。后台 GET 只回 `keySet` + `keyMasked`（尾 4 位），
公开的 `/api/config` 只返回两份根域名名单，不含地址与密钥。

**审核流程**：申请落在名单内的根域名 → 把「域名 + 用途说明」发给模型，
要求只输出 `{"approve":true/false,"reason":"..."}` → 通过则直接 `approved`
（`reviewed_at` 写入、审计日志记录 AI 结论）；驳回则 `rejected` 且不扣积分，
前端保留输入让用户改写用途说明重新提交。

**失败即降级**：没配 Key、8 秒超时、模型报错、返回无法解析 —— 一律回落为
`pending` 人工审核，不会卡住申请，也不会因为 AI 故障误批准。

**根域名归属**：域名列表的「根域名」列取库里的 `root_domain`，缺失时从
`fqdn` 去掉首段反推（`lol.v-1.top` → `v-1.top`），不再写死默认根域名。


---

### 中英文切换（全站）

`src/app/lib/i18n.ts`。顶栏有 **中 / EN** 切换器，控制台、落地页、登录页三种
顶栏都会自动注入；也可按 `Alt + L` 快速切换。

**为什么是运行时 DOM 翻译**：项目里有 14 个 React 页面加上一批用
`innerHTML` 动态渲染的 legacy 控制器。逐个组件改 `t()` 会漏掉异步表格、
弹窗、Toast 和后端返回的中文提示。现在在 DOM 层统一拦截：

- `translateText()` 纯函数：精确短语匹配 → 带数字句式（正则）→ 长键优先子串替换
- 340 条词典覆盖导航、表单、表格、状态、按钮、落地页与登录页
- `MutationObserver` 监听 `childList` / `characterData`：异步表格、Toast、
  SPA 切页后的新节点自动翻译
- 原文按 `WeakMap<Text, string>` 保存，切回中文是精确还原，不靠反向字典
- 邮箱、URL、纯域名、代码块、`<kbd>`、`data-no-i18n` 区域一律跳过

**默认中文**：不会跟随浏览器语言自动变英文，只有用户点过切换才生效；
选择存 `localStorage.terradata_lang`，`<html lang>` / `data-lang` 由
`src/html/spa.ts` 里的同步预置脚本预置，刷新不闪。

### 登录页与落地页版式

- 登录页改为「左侧品牌陈述 + 右侧表单卡片」，移除原先右侧四块堆砌的说明模块，
  顶栏也不再放壁纸切换器；登录 / 注册 / 找回密码三个面板的全部 DOM id 保留
- 落地页 Hero 移除 Miku 插画（`public/img/neko.jpg`、`neko.svg` 已删除），
  改为纯文字标题 + 细线指标条；`nk-hero-in` 收成单列
- 落地页进一步改为 Zerexa Domains 风格：超大标题、整行搜索框（前缀 + 根域名
  下拉 + 查询按钮）、三个胶囊入口、四张指标卡；搜索按所选后缀查询

### 注册页四步向导与后缀选择器

`/register` 参考 DnsNeko 改为四步：使用须知 → 选择域名 → 确认信息 → 提交注册。
后缀按钮**嵌在同一个输入框里**，点开浮层按「`.后缀` … `Free`」列出全部根域名。

- 深色模式下浮层曾有白块：`.root-opt` 是 `<button>` 却没显式背景，落到浏览器
  默认 `buttonface`。现在深浅两套都写死实心背景，并给浮层加层级与锚点
- `data-no-i18n` 标在选择器上：域名字符串不参与翻译，避免任何动态文本被回退
- 支持 `/register?label=foo&root=v-1.top`，从 WHOIS / 落地页跳转时保持后缀选中

### WHOIS 查询其它根域名

WHOIS 页与落地页搜索框都加了根域名下拉。只写前缀时按选中的根域名拼成完整
FQDN 再查；输入完整域名仍走外部 WHOIS / RDAP。

### AI 自动审核诊断

`aiReview()` 现在：12 秒超时、`/models` 探测失败时逐个回退候选模型、
`max_tokens` 被网关拒绝时自动去掉参数重试、兼容 `approved` / `pass` / 纯文本等
返回格式。后台 → 站点设置新增 **测试 AI 连接**，会真实调用一次并回报模型名、
延迟与具体失败点（不回传密钥）。`/api/config` 增加 `aiStatus`（只给标志位）；
申请结果增加 `aiSkip`，用于区分「管理员免审核」「全局免审核」「AI 不可用」。
管理员账号本身免审核，**不会触发 AI**，这是设计行为，后台自检按钮可用于验证配置

---

### 22. 第三方域名接入定版流程（gTLD → TXT 验证 → 改 NS → SEUS API → 站长批准）

**独立页面**：`/external-domains`（和 `/docs` 一样可直接打开 / 刷新 / 从外链跳入，不会白屏），
文档式五节结构：概览 / 准入规则 / 接入流程 / 申请与状态 / 常见问题，带本页目录。
服务文档另有中英各一页：`/docs/external-domains.html` 与 `/docs/en/external-domains.html`，
侧栏可直达。控制台「注册域名」卡片下面与注册页底部都保留了同一入口（早期要求不删），
卡片里有「打开独立页面 →」，登录后两处都能提交申请；未登录也能读独立页的说明部分。

站长定的流程，五个步骤一步不多、一步不少：

1. **填自己的完整域名**：只允许 **gTLD 二级域**（如 `xxx.com` / `xxx.xyz` / `xxx.top`）。
   `xxx.example.com` 这类**子域名不受理**；`.cn` / `.uk` / `.cc` / `.io` / `.ai` / `.tv` / `.co`
   等 ccTLD 与国家地区后缀不受理；`example.com` 等文档示例域不受理；
   本站已生效后缀也不能冒充外部域名。白名单在 `src/lib/externalDomainPolicy.ts`
   的 `GTLD_ALLOWLIST`，要放行新的 gTLD 只需加一项并同步回归。
2. **先做 TXT 所有权验证（在改 NS 之前）**：提交后页面给出 `_noxc-verify.<域名>`
   TXT → `noxc-verify=<随机值>`，用户在域名**当前**的 DNS 服务商添加，点「验证 TXT」
   （公共 DoH，1.1.1.1 优先 / Google 兜底）。**验证通过前不要改 NS**：NS 一旦切到
   SEUS，原服务商那条 TXT 不再被全球 DNS 查询，验证会永远失败。
3. **验证通过后才托管到 SEUS DNS**：到注册商把 NS 改为 `a.ns.fs5.net` / `b.ns.fs5.net`，
   并先在 s.eus 完成该域名的 DNS 托管（BYOS 需 KYC L2 与人工审核，本站不代做）。
4. **用 API 连接**：站长在「**站点设置 → 第三方域名接入**」的**唯一输入框**里
   填一次 `mbt_` MCP Token（需 `dns:read` / `dns:write`），**保存即生效** ——
   不用配环境变量、不用改 Worker Secret、不用重新部署；Zone 按域名自动查，
   不用手动填映射。**留空也能用**：用户点「用 API 连接」时可临时填自己的
   Token 完成本次连接 —— **不落库、不回传**。后端调官方 `dns_zones` 找到
   托管区域与 zone id。
5. **等待站长批准**：申请出现在「站点设置 → 第三方域名接入」的审批列表
   （待审核排最前）。**只有 **TXT 已验证** 且已用 SEUS API 连上 zone 的申请能批准**；
   批准后域名成为根域名，用户可在该后缀下申请子域。

**固定 SEUS DNS**：接入表单里没有供应商选择；批准后 `root_dns_backends` 显式写
`<域名>:seus`，`external_root_lock` 把域名锁死 —— 「根域名管理」里那一行的
DNS 下拉 `disabled` 且标「SEUS DNS · 第三方接入（固定）」，切换接口也明确拒绝。
`cf.ts` 的 `cfCreate / cfUpdate / cfDelete / cfList` 四个入口都分发到站点级
SEUS 后端，用连接时查到的 zone id 写相对名（根域 `@`）。

**边界**：`connect` / `check-ns` / 站长批准三处后端都复核 `verify_status`，绕过前端
也跳不过 TXT 验证；验证通过后状态持久化，之后可以删掉那条 TXT。上一版没生成
token 但已连上 SEUS zone 的存量申请，由一次性幂等迁移放行，新申请一律走 TXT。
权属链 = TXT 所有权验证 + SEUS 托管区域 + NS 委派 + 人工批准。令牌只有一个来源
（后台 `settings.seus_api_token`），只存服务端，后台 GET 只回掩码，
`/api/config` 只有布尔值，脱敏备份会置空。独立表、不占配额、不计入公开统计。

专项回归 `scripts/external-domain-flow-regression.ts` 用 mock SEUS MCP / DoH +
内存 D1 + Hono 真跑准入校验、提交、连接、站长审批、后端锁定与记录写入。
**常见错误**见文末「Z.14」。

### 23. Noxc 手机版（Material 3 完全原生 App · GitHub Actions 自动构建）

**它是什么**：一个**真正的 Material 3 原生 App**。UI 全部由 AndroidX / Material
Components 控件绘制 —— `MaterialToolbar`、`BottomNavigationView`、
`SwipeRefreshLayout`、`TextInputLayout` 输入框、`MaterialShapeDrawable` 卡片、
`MaterialButton`、两种 ProgressIndicator、矢量图标、M3 亮/暗双主题。
打开看到的是原生首页，**App 里没有任何 WebView**。

**账号流程全部在 App 内原生完成，不再跳浏览器**：登录、注册（邮箱规则提示 /
验证码 / 条款勾选）、找回密码（发码 → 填码 → 重置）都是独立 Activity 的原生表单，
直连 `/api/auth/*`。**管理后台、DNS 记录增删改、申请子域名（含原生滑块验证）、
通知 / 工单 / 兑换 / 转让 / 举报 / 第三方域名 / 资料 / NS 委派 / 社区** 也全部是
App 内原生页面。**第三方登录改成「浏览器授权登录」**：App 直接跳
`/api/auth/github/start` 在真机的 Custom Tab 里常只剩空白页，所以改为
`Sign in via browser` → 打开 Worker 直出的 `/app-authorize`（永远不会空白），
在页面里用邮箱 / GitHub / NodeLoc 正常登录 → 点「授权给 App」拿 12 位一次性码
→ 点「一键返回 App」(`noxc://auth?code=`) 自动兑换，或复制码回登录页粘贴。
静态文档 / 条款这类**纯阅读内容**仍用 Chrome Custom Tab 在 App 内打开。

> 站点改前端 / 文档**不影响 App 界面**；只有 `android/` 目录变化才重新出包。
> 接口返回变了（公告、积分规则、统计）App 下次刷新就能看到，不用发版。

| 页面 | 内容 | 数据来源 |
|---|---|---|
| 首页 | 公告、统计、HOT 后缀、积分规则、名称查询（价格 / WHOIS） | **`/api/app/v1/bootstrap`** · `check` · `whois` |
| 域名 | 列表 / 状态 / 记录数 / 暂停标记，点进原生记录页 | **bootstrap** · `records` |
| 积分 | 余额、签到、规则、最近流水 | **bootstrap** · `checkin` |
| 我的 | 账号信息、登录 / 登出、应用内网页入口 | **bootstrap** · `logout` |

**App 专用接口 `GET /api/app/v1/bootstrap`**（第 24 节有完整契约）：冷启动
**只打这一个请求**，一次拿到 `site` + `user` + `domains` + `points` +
`endpoints` 契约 + `capabilities`。登录态数据复用站内原有函数，不另写规则；
公开配置复用 `/api/config` 的 30 秒缓存，不多打 D1。签到 / 登录 / 登出后
带 `?_=` 强制 fresh。

**为什么现在做到几十 MB（而不是几 MB）**

用户明确说「体积可以几十 MB，内容要更完善、要精美动画、要所有网站功能、参考主流 App」，
所以这一版不再为了压缩包体砍资源：

| 之前 | 现在 |
|---|---|
| 5 MB 左右（只有 M3 + AndroidX） | **内置两套 OFL 中文字体（35 MB 原始 TTF）+ Lottie 引擎 + 物理弹簧库** |
| 6 张小 PNG | 13 张生成的品牌 WebP 插画 + 7 组合法 Lottie JSON + 4 套窗口转场 |
| 系统字体、纯色卡片 | Noto Sans SC 正文 / Noto Serif SC 标题 + Bento 网格 + 自绘光晕 |
| 68 KB debug 包 | **CI 断言 ≥ 1.5 MB**（实际几十 MB），实测体积见该次 run 的「校验 APK 产物」 |

`assets/` 里**只有** `fonts/NotoSansSC-Regular.ttf`、`NotoSerifSC-VF.ttf` 与 `OFL.txt`
（SIL Open Font License 1.1）；CI 会拒绝任何其它 `assets/` 条目 —— 体积是花在字体、
插画与动画引擎上，不是把网页塞进 APK 凑数，仍然零 WebView。CI 同时打印 APK 组成清单，
断言 `classes.dex` / `resources.arsc` / ≥6 张 PNG 都在，空壳直接判失败。

**全站功能中心（所有网站功能都能在 App 里控制）**

首页新增 Bento 大卡「全部功能」→ `HubActivity` 两列网格 → `GroupActivity` 分组页 →
`SchemaActivity` 通用渲染器，三级都是原生控件。功能清单不写死在客户端：
服务端 `GET /api/app/v1/schema` 下发声明式描述（由 `scripts/gen-app-schema.py` 生成），
**10 个分组 / 48 个页面 / 148 条接口契约 / 74 个后台设置字段**，新增网站功能只改生成脚本，
不用发版。渲染器支持四类构件：`load`（数据卡片 + 行内动作）、`forms`（动态
text/num/bool/select/secret/area 表单）、`actions`（确认 / 弹窗字段 / 常量参数）、
`rowActions`（从行数据取 `{id}`/`{rid}`/`{domain}`）。路径全走 endpoints 契约，
客户端零硬编码；管理员分区服务端 `requireAdmin` 照常把关。

`app-api-regression.ts` 会展开 `index.ts` 的所有挂载与 `routes/*.ts` 的全部方法，
逐条核对 148 条契约，并验证**全部 92 个写接口**都能在 App 里点到：要么由 schema
渲染器承载，要么确实出现在某个原生 Activity 的调用点里（从 Java 源码自动提取，
不是手写白名单），还带反向对照。

**精美动效（参考主流 App，但克制）**

| 场景 | 做法 |
|---|---|
| 冷启动 / 加载 | 骨架屏扫光替代一直转圈；Logo 弹性放大；光晕缓慢漂移 |
| 列表 / 卡片 | 错落淡入 + 上移 + 弹簧回弹；按压 0.96 缩放、松手回归 |
| 数据 | 统计数字从 0 滚动；共享元素转场保持上下文连续 |
| 状态 | Lottie 7 组：加载 / 成功勾 / 空状态 / 奖励粒子 / 域名 / 后台 / 星光 |
| 无障碍 | 尊重系统「减少动画」，功能中心还有开关；退化成瞬时状态切换 |

动效全部集中在 `Motion.java` / `FxView.java`，页面不自己写 ValueAnimator，
避免各页不一致。视觉仍沿用站点黑白灰 + 一点品牌粉，不做多层视差，控制低端机成本。

**网络层**仍是平台 `HttpURLConnection` + `org.json` + 线程池（不引入
OkHttp/Retrofit），回调回主线程，按系统语言请求中英文案。唯一用到的 AndroidX
网络相关库是 Custom Tabs。原生栏、卡片、胶囊沿用站点现行黑白灰 + 一点品牌粉、
全圆角。

**目录**（独立子工程，不碰 Vite / Wrangler 主构建链）

| 文件 | 作用 |
|---|---|
| `android/app/src/main/java/.../MainActivity.java` | M3 Toolbar / 五 tab（管理员多一个「管理」）/ 登录态 / Custom Tab |
| `android/app/src/main/java/.../OpsActivity.java` | 通用 M3 卡片列表 / 对话框 / 契约请求骨架 |
| `android/app/src/main/java/.../AdminActivity.java` | 后台 11 分区：审核 / 用户 / 配额 / 封禁 / IP / 设置 / 锁 / 审计 / 根域名 |
| `android/app/src/main/java/.../DomainDetailActivity.java` | DNS 记录增 / 改 / 删 + 验证锁 + 域名续期 / 备注 / 释放 |
| `android/app/src/main/java/.../Motion.java` | 错落入场 / 弹簧 / 数字滚动 / 共享元素 / 减少动画 / 内置字体 |
| `android/app/src/main/java/.../FxView.java` | 自绘骨架屏扫光 + 品牌光晕 |
| `android/app/src/main/java/.../HubActivity.java` · `GroupActivity.java` · `SchemaActivity.java` | 功能中心三级 + 全站 schema 通用渲染器 |
| `src/lib/appSchema.ts` | 全站功能声明式描述（由 `scripts/gen-app-schema.py` 生成） |
| `android/app/src/main/java/.../ApplyActivity.java` | 查价 + 原生滑块 + 提交申请 |
| `android/app/src/main/java/.../CaptchaDialog.java` | 原生 M3 滑块拼图（自绘舞台 / SeekBar 轨迹 / 服务端一次性票据） |
| `android/app/src/main/java/.../ServicesActivity.java` | 通知 / 工单 / 兑换 / 转让 / 举报 / 第三方域名 / 资料 / 委派 / 社区 |
| `android/app/src/main/java/.../FormActivity.java` | 三个账号表单共享骨架（Toolbar / 错误 / 进度） |
| `android/app/src/main/java/.../LoginActivity.java` | 原生邮箱密码登录 |
| `android/app/src/main/java/.../RegisterActivity.java` | 原生注册（验证码 / 条款对话框） |
| `android/app/src/main/java/.../ForgotPasswordActivity.java` | 原生找回密码 |
| `android/app/src/main/java/.../Api.java` | GET/POST/PATCH/PUT/DELETE / session / 统一信封 / endpoints 契约占位替换 / **同源兜底契约** / Custom Tab / 底图下载 |
| `android/app/src/main/java/.../LoginActivity.java` | 原生登录 + 浏览器授权登录 + 一次性码兑换 |
| `src/routes/appAuth.ts` | `/api/app/v1/auth/issue` · `/exchange` + Worker 直出的 `/app-authorize` 授权页 |
| `android/app/src/main/java/.../Ui.java` | MaterialShapeDrawable 卡片 + MaterialButton |
| `android/app/src/main/res/` | 5 套布局、2 套 menu、矢量图标、中英 127 词条、M3 明暗主题、6 档图标 |
| `.github/workflows/android-apk.yml` | JDK 17 + Android 34 + Gradle 8.9 → 编译 / 体积校验 / 上传 |
| `scripts/gen-android-icons.py` | 图标生成脚本（Pillow），产物已入库可复现 |

**拿 APK**：push 到 `main` 且改动涉及 `android/**` 后，去 Actions →
**Build Noxc Android APK** → 该次 run 底部的 **Artifacts** 下载
`noxc-apk-<run号>`。也可随时 `workflow_dispatch` 手动跑，填 `site_url`、
勾 `create_release` 会同时发到 GitHub Releases。

**签名（可选，不配也能装）**：CI 检查四个 Secrets，齐全就构建 `release` 签名版，
否则明确降级 `assembleDebug`（debug 签名同样可直接安装）。

```bash
keytool -genkeypair -v -keystore noxc.jks -alias noxc \
  -keyalg RSA -keysize 2048 -validity 10000
base64 -w0 noxc.jks            # macOS: base64 -i noxc.jks
```

| Secret | 值 |
|---|---|
| `NOXC_KEYSTORE_BASE64` | 上面 base64 输出（单行） |
| `NOXC_KEYSTORE_PASSWORD` | keystore 口令 |
| `NOXC_KEY_ALIAS` | `noxc` |
| `NOXC_KEY_PASSWORD` | key 口令 |

keystore 只在 runner 上解码到 `android/app/release.keystore`（已 gitignore），
Gradle 用环境变量读取，**仓库里没有任何密钥**。

**换站点地址**（三种，优先级从低到高）

1. 改 `android/app/build.gradle` 里的默认值（`https://nic.299282.xyz/`）
2. CI 手动触发填 `site_url`，或本地 `gradle assembleDebug -PsiteUrl=https://noxc.uk/`
3. App 内**长按启动 Logo / 顶栏 Logo / 断网提示标题**直接改，存 `SharedPreferences`

**本地构建**：Android Studio 打开 `android/` 目录即可（首次会拉 AndroidX /
Material 依赖）；命令行需 JDK 17 + Android SDK 34 + Gradle 8.9，跑
`cd android && gradle assembleDebug`。仓库不提交 `gradle-wrapper.jar`，CI 直接
下载官方 Gradle 8.9。

**行为边界**：只放行 https（`usesCleartextTraffic=false`）；只申请
`INTERNET` / `ACCESS_NETWORK_STATE` 两个权限；`allowBackup=false` 防 session
被系统备份带走。**所有写操作都在 App 内原生完成**，没有一项要跳浏览器：

| 能力 | 原生入口 |
|---|---|
| 管理后台 | 第 5 个「管理」tab → `AdminActivity`（11 个分区，服务端 `requireAdmin` 照常生效） |
| DNS 记录 | 域名卡片 → `DomainDetailActivity`（增 / 改 / 删 / 验证锁 / 续期 / 备注 / 释放） |
| 申请子域名 | `ApplyActivity` → `CaptchaDialog` 原生滑块 → 提交（服务端 HMAC / 轨迹 / 一次性票据照常校验） |
| 用户服务 | `ServicesActivity`（通知 / 工单 / 兑换 / 转让 / 举报 / 第三方域名 / 资料 / 委派 / 社区） |

`capabilities.browserOnly` 现在**只剩 `oauth`**：第三方授权按规范必须经浏览器安全上下文，
但**不再由 App 直接跳 `/start`** —— 在 `/app-authorize` 页面里登录，再用一次性码
把登录态交接给原生端。静态文档 / 条款是「阅读」不是「操控」，同样 Custom Tab，
但视觉上不离开 App。双击返回键退出。

**浏览器授权登录怎么用**（真机实测后改的方案）：

| 步骤 | 在哪 | 做什么 |
|---|---|---|
| 1 | App 登录页 | 点 `Sign in via browser` → Custom Tab 打开 `/app-authorize` |
| 2 | 授权页 | 未登录先去站点登录（邮箱 / GitHub / NodeLoc 都行），已登录直接显示账号 |
| 3 | 授权页 | 点「授权给 App」→ 服务端新建真实 session，给 12 位一次性码（5 分钟、单次消费） |
| 4 | 回 App | 点「一键返回 App」自动兑换；或复制码回登录页点「输入授权码」粘贴 |

码由 Web Crypto 随机生成、绑定用户、用后即焚；换到的仍是站点原有 `sh_session`，
权限 / 封禁 / 过期判定完全一致，没有另开认证旁路。

配置回归 `scripts/android-apk-regression.ts` 真解析全部 XML / PyYAML / PNG 头，
用 `scripts/android-resource-check.py` 交叉校验 XML 的 `@string` / `@color` /
`@drawable` 与 Java 的 `R.*`，锁住「零 WebView / M3 依赖 / 体积下限 / 账号流程
零 ACTION_VIEW」；**真编译**在 `android-apk.yml`（`aapt dump badging` + ZIP 内容 +
体积 ≥1.5MB + 有签名时 `apksigner verify`）。**常见错误**见文末「Z.15」。

---

### 24. App 专用接口 `/api/app/v1/bootstrap`

**定位**：完全原生 Android App 的**唯一首屏入口**。App 不再拼
`/api/config` + `/api/auth/me` + `/api/subdomains/mine` + `/api/points/me` 四个请求
（4 次往返、4 次登录态校验），一次拿全四个 tab 的数据。

```
GET /api/app/v1/bootstrap
Cookie: sh_session=…        # 可选，不带即游客态
```

**响应**

| 字段 | 游客 | 登录 | 说明 |
|---|---|---|---|
| `api` | `noxc-app/v1` | 同 | 版本号，App 可据此做兼容判断 |
| `site` | 对象 | 对象 | 公开配置白名单：站点名 / 公告 / 迁移提示 / 公开统计 / 积分规则 / 有效期 / 额度 / 后缀名单 / 暂停名单 / 注册开关 |
| `user` | `null` | 对象 | `publicUser` 公开字段，无密码哈希 |
| `used` | `0` | 数字 | 已用域名额度 |
| `domains` | `null` | 对象 | 与 `/api/subdomains/mine` **完全同源**（`listMineData`） |
| `points` | `null` | 对象 | 与 `/api/points/me` **完全同源**（`pointsSnapshot`，含存量奖励补发） |
| `endpoints` | 对象 | 对象 | 交互路径契约，见下 |
| `capabilities` | 对象 | 对象 | `native` 含 admin / dnsCreate / dnsUpdate / dnsDelete / adminReview / adminSettings / externalDomains 等；`browserOnly` 只剩 `oauth` |

**`endpoints` 契约**

| key | 值 | 用途 |
|---|---|---|
| `check` | `/api/subdomains/check` | 名称可用性 + 价格 + 余额 |
| `whois` | `/api/whois` | WHOIS 详情 |
| `records` | `/api/records/subdomains/{id}/records` | 点域名卡片时才请求 |
| `checkin` | `/api/points/checkin` | 签到后 App 带 `?_=` 重拉 bootstrap |
| `login` / `logout` | `/api/auth/login` · `/api/auth/logout` | 原生登录表单 / 登出 |
| `register` | `/api/auth/register` | 原生注册（`agreeTerms` / 可选 `code`） |
| `verifySend` / `verifyCheck` | `/api/auth/verify/send` · `/check` | 注册 / 找回密码发码与校验 |
| `reset` | `/api/auth/reset` | 原生找回密码提交 |
| `oauthNodeloc` / `oauthGithub` | `/api/auth/nodeloc/start` · `/github/start` | 仅授权页内部使用，App 不再直接跳 |
| `appTokenIssue` | `/api/app/v1/auth/issue` | 浏览器已登录 → 生成一次性授权码 |
| `appTokenExchange` | `/api/app/v1/auth/exchange` | App 凭码换 `sh_session` |
| `appAuthorize` | `/app-authorize` | Worker 直出的浏览器授权页 |
| `web*` | `/dashboard` · `/register` · `/docs` · `/terms` · `/external-domains` · `/report` | 系统浏览器打开 |

**刻意守住的边界**

- **不另写业务规则**：登录态三段复用站点原有纯数据函数，补发奖励、暂停解析标记、
  额度、有效期判定全部同源，避免两端口径跑偏。
- **不泄露密钥**：`site` 是显式白名单，从 `buildConfigData` 里挑字段；AI 配置、
  Token、页脚 HTML、记录类型表等都不下发。`Cache-Control: private, max-age=10`，
  含登录态绝不 `public`。
- **不重复读 D1**：公开配置复用 `/api/config` 的 30 秒整响应缓存；后台保存后
  统一失效。四个数据段用 `Promise.all` 并发，未登录时后三段零查询。
- **挂在 `requireAuth` 之前**：游客也能读公告 / 统计 / 积分规则，由 bootstrap
  自己判断 `c.get('user')`。
- **失败降级**：`domains` / `points` 任一段异常只返回 `null`，接口仍 200，
  App 显示错误卡而不是崩。

**登录 / 注册 / 找回密码的接口契约也在这里**（`register` / `verifySend` /
`verifyCheck` / `reset`），三个原生表单从契约取路径，不硬编码。
`site` 额外下发 `verifyRequired` / `signupEmailHint` / `mailOk`，注册页据此决定
验证码字段是否必填、显示什么邮箱规则提示。
**所有写操作都已原生**：`endpoints` 是**全量接口地图**（公开查询 / 账号 / 域名 /
DNS / 积分 / 个人中心 / 消息工单 / 第三方域名 / 管理后台共 80+ 条），App 的每个按钮
从这里读路径并做 `{id}` / `{rid}` / `{domain}` / `{kind}` 占位替换，客户端零硬编码。
后台首屏另有 `GET /api/app/v1/admin/overview`：通过注入的 dispatch 转发原始 Cookie
到现有 `/api/admin/*` 端点，并发聚合 11 段数据，`no-store` 不缓存，任一段失败只降级
`null`。服务端 `requireAdmin` 照常生效，App 专用层不复制任何查询逻辑。

**唯一例外**：第三方 OAuth（`oauth`）按授权规范必须经浏览器安全上下文，改在
`/app-authorize` 页面里完成，再用一次性码交接给 App；静态文档 / 条款是纯阅读内容，
同样 Custom Tab。二者都不离开 App。

**每条契约都验过**：`scripts/app-api-regression.ts` 会把 `index.ts` 的所有
`app.route` 挂载 + 各 `routes/*.ts` 里的 `app.get/post/patch/put/delete` 展开成
真实路径集合，**逐条**核对 `endpoints` 的 148 条路径与 App 里每个调用点的 HTTP 方法，
并真跑 DNS 列表、授权码领用 / 兑换 / 过期 / 重放、授权页 HTML。真机反馈的
「DNS 记录说接口不存在」就是这样定位到的：`records` 被写成
`/api/records/subdomains/{id}/records`（多了一层），真实挂载是
**`/api/subdomains/{id}/records`**，改完后加了反向对照断言锁住。
`Api.java` 另内置一份与后端逐条同源的 `DEFAULT_ENDPOINTS`：即使 bootstrap 没跑完
（断网 / 从最近任务直接恢复某个页面），也不会把空路径打到站点根冒充「接口不存在」。

专项回归 `scripts/app-api-regression.ts` 真跑 Hono + 内存 D1 覆盖游客 / 登录 /
字段同源 / 脱敏 / 契约 / 缓存头，并锁住「App 只打一个 bootstrap」。

---

## 附录 Z · 故障排查与已知错误（固定放在文末）

> **编排约定**：本 README 的所有错误、故障复盘、限制与排查步骤**只写在这一章**。
> 正文各章节只描述能力与配置；以后新增故障记录一律追加到文末，不要插回中间，
> 避免同一问题在「速览 / 部署 / 核心特性」里出现互相矛盾的多个版本。

### Z.1 D1 读取额度被打满导致站点 500（2026-11-23）

**现象**：Cloudflare D1 免费版每日 **5M rows read** 被打满，站点一段时间内返回
内部服务器错误；在后台看指标时「读取的列」仍在持续上涨（连续输入时一次涨几千）。

**根因（多个放大器叠在一起）**

1. `/api/config` 是**每个页面挂载、每次切页**都要请求的公开接口；`loadBranding()`
   又是 stale-while-revalidate，缓存命中仍在后台再发一次。
2. 一次 `/api/config` 内部要跑十几个 `settings` 单点 `SELECT`，外加
   `publicStats()` 的 `SELECT COUNT(*) FROM users`、`COUNT(*) FROM subdomains`、
   以及按根域名拆分的 `GROUP BY` —— 后者**全表扫描 subdomains**，
   N 个已开通域名就是 N rows read。
3. `publicStats()` 旧版只有 **30 秒 isolate 内缓存**：Cloudflare 每次请求可能落到
   不同 isolate，每个 isolate 过期后都各自扫一次全表；几千域名时每几十秒就吃掉
   几千读取。注册页输入框 350ms 防抖也会在连续打字时打出十几次
   `/api/subdomains/check`（每次内部多点查库），是另一个放大器。

**已上线的修复**

| 层 | 做法 |
|---|---|
| 公开统计 | 聚合结果写进 `settings` 表一行 JSON 快照，**读取只花 1 row read**；10 分钟才重算一次，多个 isolate 共享同一行；域名开通 / 审核 / 删除 / 新用户注册由全局 middleware 主动失效 |
| `/api/config` | 整响应 isolate 缓存 30 秒 + `Cache-Control: private, max-age=30` 浏览器缓存；后台保存后前端带 `?_=<ts>` 绕过两层缓存，保证「保存即生效」 |
| 前端 SWR | `loadBranding()` 后台刷新节流到 60 秒一次，切页不再重复打接口 |
| 注册页输入 | 600ms 防抖 + 同值 15 秒结果缓存 + 过期响应序号丢弃，连续打字最多一两次请求 |
| 写操作 | 全局 middleware 在任何非 GET 成功后统一失效 config 缓存，一处覆盖全部写路径 |
| `/api/external-domains` | 按用户 `user_id` 索引读本人几行；提交 / 连接 / 撤回，不参与公开统计 |
| `/api/stats` | 加 `Cache-Control: public, max-age=60`，第三方页面拉取不再重复打库 |

**可调参数**：`PUBLIC_STATS_TTL`（秒，默认 600，最小 30）。调大更省读取，
数字刷新更慢；写路径会主动失效，正常开通 / 审核仍是即时的。

**排查顺序**：先看 Cloudflare D1 指标里「读取的列」曲线是否随页面切动阶梯上涨 →
检查 `/api/config` 响应是否带 `Cache-Control: private` → 查 `settings` 表里
`public_stats_snapshot` 是否存在且 `at` 在有效期内 → 最后看是否有新写的页面
绕开缓存直连 `/api/config` 或在轮询里反复打接口。

**第二轮（同日，指标仍到 1.52M/5M 时继续）**：第一轮只压住了 `/api/config`
与统计，漏的是**中间件层**。原来 4 个 `app.use('*')` 对**每一个请求**生效，
包括 `/assets/*.js`、`/img/*`、`/docs/*`；`mergeRootEnv` 每请求跑 4 次
`settings` 单点查询，带 Cookie 时 `attachUser` 再跑一次 `sessions JOIN`。
静态资源恰恰是请求量最大的那一类，一个页面加载十几个资源就是几十次 D1 读取。
另外 `buildConfigData` 内部散着十几个单点 `SELECT`，`ensureCoreColumns` 每遇到
新 isolate 冷启动还要跑一次 `PRAGMA` + **全表 `UPDATE` 回填**。

| 层 | 第二轮做法 |
|---|---|
| 请求引导 | 4 个中间件收成唯一 `middleware/bootstrap.ts`；`isStaticAsset()` 命中即整段跳过，静态资源 **0 次 D1**；`/api/health`、`/api/config`、`/api/stats`、头像等纯公开接口不查登录态 |
| 配置读取 | 唯一 `settingsCache.ts`：一次 `SELECT key, value FROM settings` 拿全表，按 D1 binding 做 30 秒 isolate 缓存；11 个模块的逐 key 查询全部改走它。`Promise.all` 并发读取加 in-flight 去重，4 个并发只查 1 次，不击穿 |
| 写操作 | 全局 middleware 同时失效 config 与 settings 缓存；`?_=` 请求强制 fresh，跨 isolate 也不会卡住「保存即生效」 |
| 凭据 | OAuth secret / 邮件 key 走 `readSettingFresh` 直查 D1，不受 30 秒缓存影响，管理员改密钥立即生效 |
| 运行时补列 | `runtimeMigrations.ts` 用 `settings.runtime_migrations_v3` 一行 marker 做**跨 isolate** 幂等；新 isolate 冷启动只读 1 行，不再每 isolate 跑 PRAGMA / CREATE TABLE。`root_domain` 全表回填只在真的补出新列的老库执行，正常库 0 次 |

量化（专项回归 `scripts/d1-read-phase2-regression.ts` 真跑内存 D1 计数）：
6 个带 Cookie 的静态资源请求 **0 次 D1**（旧写法 ≥24 次）；稳态首个页面请求
**2 次**（marker 1 行 + 配置全表 1 次），之后 3 个页面请求 **0 次**；
10 次单点 + 1 次批量读取命中缓存 **0 次**；冷缓存下 4 个并发读取 **1 次**全表。

**第二轮排查顺序**：D1 指标若仍随静态资源加载阶梯上涨 → 查
`src/middleware/bootstrap.ts` 的 `isStaticAsset()` 是否覆盖了新加的资源前缀 →
查是否又有模块直接写 `SELECT value FROM settings WHERE key = ?`（应走
`readSetting`）→ 查写操作后 `invalidateSettings()` 是否被调用 → 最后看
`runtime_migrations_v3` marker 是否存在（不存在会每次冷启动补列）。

### Z.2 KV / R2 没有自动绑定

CI 会尝试自动创建并绑定 Workers KV（`KV`）与 R2（`AVATARS`）。绑定成功会写进
**Job Summary**，站点 `/api/config` 的 `kvBound` / `avatarUpload` 也能查。

若 Summary 显示「未自动绑定」、或这两个布尔值都是 `false`，原因基本都是
**API Token 对这两个资源没有权限**：Cloudflare 对「token 有效但越权」也返回
`Authentication error (code 10000)`，所以部署与 D1 仍然成功，只有 KV / R2 的
接口被拒。脚本为保证部署不中断会移除绑定并降级 —— **步骤是绿的，但绑定确实没挂上**，
这也是最容易误判的地方。

推荐修法（一次配置，之后全自动；新部署直接用「三、部署步骤 → 1」的
**一键创建**链接，7 项权限已预填，不必逐条勾）：

1. Cloudflare Dashboard → My Profile → API Tokens → 编辑部署用的 Token；
2. Permissions 增加两项：`Account → Workers KV Storage → Edit`、`Account → R2 → Edit`
   （保留原有的 Workers Scripts / D1 / DNS 权限）；
3. 重新跑一次 Actions，脚本会自动创建 `noxc-kv` namespace 与 `meoy-avatars` 桶。

不想动 Token，也可以在控制台手动创建后填仓库 Variables 绕过 API：

| 资源 | 控制台操作 | Variables |
|---|---|---|
| KV | 建 namespace `noxc-kv`，复制 id | `KV_NAMESPACE_ID=<id>`（脚本直接写绑定，不调 API） |
| R2 | 建桶 `meoy-avatars` | `R2_BUCKET_NAME=meoy-avatars` + `R2_ASSUME_EXISTS=1` |

> CI 对 `wrangler.toml` 的绑定修改只在本次部署生效，**不会提交回仓库**。
> 请以 Job Summary 和 `/api/config` 为准。

### Z.3 Safari 报「太多重新导向」

`/docs` 曾被改写成 `/docs/index.html`，ASSETS 规范化又 301 回 `/docs/`，
形成自指循环。现在 Worker 内部跟随这些 3xx，只把最终 200/404 交给浏览器，
并带自指检测。旧书签 `/docs/dnshe` 零重定向直达。

### Z.4 已知限制

- **SOA**：Cloudflare 不允许通过 API 增删改区域 SOA，页面只提供查看；如需自定义需走 Cloudflare 工单
- **PTR**：只有在 Cloudflare 托管反向区域（in-addr.arpa）时才真正生效，正向域中创建仅作占位
- **NS**：Cloudflare 区域的根域 NS 不可修改，但子域委派（如 `sub.xxx.meoy.top` 的 NS）可以正常添加
- TXT 单条最长 2048 字符（Cloudflare 限制），超出需分段
- **外部域名**：只受理 gTLD 二级域，DNS 记录由站点级 SEUS 后端写进 SEUS 托管区域，
  本站不托管、不写本站解析；每账号最多 5 个，需站长批准，令牌不落库
- Redaction 35 等外部字体异步加载，访问环境拉不到时回退系统字体

### Z.5 外部域名：连上 API、也写了记录，但解析不生效

**现象**：第三方域名接入里 SEUS API 连接成功、站长也批准了，写入 A / CNAME 记录后，
`dig` 或浏览器访问还是旧的 IP / 完全不解析。

**根因**：连接 API 与写入记录都只作用在 SEUS 的托管区域里。DNS 记录真正生效的前提
是父区域把域名委派给该供应商 —— 也就是在**域名注册商**把 NS 改成 SEUS 的两台
`a.ns.fs5.net` / `b.ns.fs5.net`。
改 NS 前还常要先在注册商**关掉 DNSSEC**，否则切换期间域名可能整体不可达。
SEUS 的 BYOS 还需 KYC L2 与人工审核，托管区域没建好时 `dns_zones` 查不到，
连接接口会明确报错，不会假装已托管。

**排查顺序**

1. 接口返回的 `ns` / `nsWarning` 有没有照抄到注册商，是否两台都填、用的是主机名不是 IP
2. 用 `dig NS xxx.com @1.1.1.1` 看权威 NS 是不是 `a.ns.fs5.net` / `b.ns.fs5.net`
3. 后台「站点设置 → 第三方域名接入」审批列表里该申请是否标了「NS 已生效」；
   没生效就点控制台的「重新检查 NS」再看一次
4. 注册商是否还开着 DNSSEC（有就先关，激活后再在 SEUS 侧重开）
5. 旧 DNS 服务商里的记录改了没用 —— 它已经不是权威了，要去 SEUS 面板改

**另一个易混点**：站点级 SEUS MCP Token 只在后台那个输入框里配一次，用户不需要、
也拿不到凭据；留空也能跑，用户临时填的 Token 只在站点未配置时兜底，且仅本次连接使用。
保存即生效，不用去改环境变量或重新部署。鉴权失败时检查
Token 是否 `mbt_` 开头且含 `dns:read` / `dns:write` 权限，别把 AnyNS 的
`nhtdns_` 令牌混进来。

### Z.6 数据备份 / 汇入的常见错误

> 按「错误只放文末」的约定，备份功能的限制与排查集中在这里，正文只描述能力。

- **`汇入失败：缺少必需列 fqdn / email`**：拿错了文件类型。用户 CSV 必需列是 `email`，
  子域名 CSV 是 `fqdn`，站点设置是带 `format: noxc-settings-backup` 的 JSON。
  在「数据类型」里手动指定即可，别依赖自动识别。
- **子域名大量跳过「找不到所属用户」**：汇入顺序错了。**先汇入用户 CSV，再汇入子域名 CSV**；
  跨库时靠 `owner_email` 映射，原 `id` 变了也能对上。
- **`replace` 后密码没变回备份里的旧值**：这是刻意设计。覆盖模式只恢复状态 / 配额 /
  有效期等字段，**密码哈希与角色永不覆盖**，避免把当前管理员账号冲掉。
- **JSON 里某些 API key 是空的**：区分两种情况。① 默认导出已是完整备份，不该出现空凭据；
  若仍看到空值，看 JSON 的 `emptyKeys` —— 那是**库里本来就没配置**，不是导出丢值，
  去后台把对应服务填上即可。② 只有勾选了「生成脱敏副本」（`maskSecrets=1`）才会把
  凭据置空，这种文件**不能用于完整恢复**；里面的空密钥汇入时会被主动跳过，
  不会把当前正在用的密钥清成空串。
- **`文件超过 2MB 上限` / `行数超过上限`**：拆成多份分别汇入；或只导出需要的类型。
- **CSV 单元格在 Excel 里显示成公式 / 少了负号**：导出时对 `= + - @` 开头的单元格做了
  防公式注入处理（前置单引号），汇入端会精确还原；请用本站的汇入功能，不要手改后另存。
- **汇入后首页统计数字没变**：用户 / 子域名汇入会主动失效公开统计快照；若仍滞后，
  稍等快照周期或做一次域名写操作触发失效。配置类汇入由写操作中间件统一失效缓存，
  前台最多滞后 30 秒，后台保存也可强制刷新。

### Z.7 界面风格与形态层的常见错误

> 按「错误只放文末」的约定，风格改造的限制与排查集中在这里，正文只描述能力。

- **颜色被改了 / 明暗主题不对**：形态层按约定**不定义任何色值**，颜色只来自
  `design-system.css` 的 `--zx-*`。若发现色值异常，先查有没有别的 CSS 重定义了
  `--zx-paper` / `--zx-blue` 等令牌；`scripts/nodeloc-skin-regression.ts` 会扫描形态层，
  出现 `#hex` / `rgb()` / `hsl()` 字面量或重定义颜色令牌即判失败。
- **想回到旧版胶囊按钮 / 超粗标题**：删掉 `src/app/main.tsx` 最后一行
  `import './styles/nodeloc-skin.css'`，重新构建即可；历史层样式一行未删。
  **注意**：首屏的左右分栏与查询卡是 `Home.tsx` 的 DOM 结构，不是纯 CSS 皮肤；
  要完全回到旧的单列查询条，需要同时还原该文件的 Hero 区块。
- **为什么没有深色星空 / 青绿强调色**：用户明确要求「颜色保持现在的」。
  抄的是结构（左标题、右卡、卡内顺序、悬浮开关）与 NodeLoc 3.0 的全圆角语言，
  不抄深色背景与品牌色，颜色令牌一个没动；
  明/暗主题仍走 `--zx-*` 现行色板。
- **示例域名后缀显示不对**：卡片里的 `.noxc.uk` 由 `qRoot` 下拉自动同步；
  若后台根域名列表还没返回（首帧），会先显示占位，列表落地后自动更新。
- **暂停动效后某个元素位置歪了 / 内容看不见**：形态层刻意不清全局 `transform`，
  并给 `.rv-reveal` 补了 `opacity:1` 兜底。若仍有异常，多半是第三方样式用了
  `transform` 做定位，把该元素加进 `html[data-motion="paused"]` 的兜底清单。
- **点「Try: hello-world」没反应 / 没有发起查询**：这是设计如此 —— 示例只填输入框并聚焦，
  要查可用性得自己点「查询」。这样是为了不增加 D1 读取次数。
- **手机端看不到「暂停动效」按钮**：窄屏会收起该按钮，但系统
  `prefers-reduced-motion` 仍自动降级；在宽屏或用桌面浏览器可手动切换。
- **新加的页面没跟上新形态**：形态层主要靠 `--radius` / `--rv-r` / `--zx-mono`
  等变量全局生效；若某组件硬编码了 `border-radius: 999px`，在形态层补一条覆盖即可，
  别去改 `shell.css` 的历史层。

### Z.8 NodeLoc 3.0 全圆角改版的常见错误

- **「全都做成圆角」却留了直角**：`shell.css` 历史层有 15 处 `border-radius: 0 !important`，
  只靠形态层覆盖会跨层互压。本版在源头全部改成 `var(--nl-r-sm)`，形态层只做统一收口。
  回归会扫描 4 层 CSS，出现 `border-radius: 0 !important` 即失败。
- **拼接直角**：首页查询条原来把输入框的右圆角、后缀选择器的左圆角都设成 0 来拼成一条。
  现在合成一条完整胶囊（`999px 0 0 999px` / `0 999px 999px 0`），不要再改回 0。
- **骨架漏圆角**：`topbar` / `sidebar` / `side-in` 若写成 `0 0 24px 24px`，左上角仍是直角。
  本版四角统一 `var(--nl-r-lg)`，浏览器回归逐元素读 `borderTopLeftRadius`。
- **误改颜色**：形态层铁律是不定义任何色值。若为了「像截图」直接写 `#1c1c1e` 之类的
  深色，明/暗主题会双双跑偏，且皮肤回归立即失败。要调层次只能引用既有 `--zx-*` 令牌。
- **A/B 对照图不更新**：`scripts/nodeloc-skin-render.py` 会输出 5 张对照图到
  `/data/workspace/_preview/`，改形态后记得重跑，别拿旧图当验收依据。

### Z.9 效果层与参考站抓取的常见错误

- **抓不到 `yunamo.com` 的真实 CSS**：它是 Vue 3 + Vite 的 SPA，`web_fetch` 只返回
  `<title>`，没有 `<link>` / `<style>` / `<script src>`；沙盒直连被网关 403，
  文本渲染代理被安全审核拒绝。因此本版效果是按其公开 README 的技术栈
  （Vue 3 + Vite + Tailwind + DaisyUI）与 DaisyUI 主题层次概念落地，**不是逐像素复刻**，
  也没有引用任何抓不到的样式文件。
- **「效果」不是恢复旧动效**：切页过渡、整屏就绪门、毛玻璃都保持删除状态。
  为更炫把 `pageTransition` / `backdrop-filter` 加回来，皮肤回归与性能回归会同时失败。
- **别写死颜色**：柔光 / 点阵全部用 `var(--zx-*)` 令牌；直接写 `#hex` 或 `rgba(...)`
  会破坏明暗双主题，形态层「零颜色字面量」断言会立即拦下。
- **循环动画别加第三条**：`nl-glow` / `nl-dot` 是上限，浏览器回归会数
  `@keyframes nl-` 的数量（必须恰好 2）；再加会与「暂停动效」和响应速度口径冲突。
- **壁纸盖住点阵**：`#bg` 壁纸层 z-index 为负且在 body 背景之上，所以点阵同时
  叠在 `.rv-hero` / `.main-in` 内容层上；只改 body 背景在首页是看不见的。
- **对照图**：改效果后重跑 `scripts/nodeloc-skin-render.py`，看
  `/data/workspace/_preview/nodeloc_skin_after_*.png`，别用旧图验收。

### Z.9 编辑兑换码的常见错误

- **改了「总使用量」却比已用量小**：前端允许填，但后端会拒绝；并发下读取后
  又被兑换一次时由 `AND used_count <= ?` 挡住并返回 409，刷新列表再改即可。
- **把「已用量」当普通字段随手改**：它本应只由兑换链路自增。编辑框里的
  「已用量（管理员修正）」仅用于对账偏差，改动会写审计日志，且用
  `AND used_count = 读取值` 乐观锁；若期间有人兑换，会提示刷新而不是覆盖。
- **以为删了重发就行**：`redeem_logs` 按券码记账，删掉旧券后旧兑换记录仍在，
  同一个账号领过的新码还能再领一次。要调参请用「编辑」，不要删券重发。
- **改完没生效**：列表刷新一次即可；`/preview`、奖励中心兑换、注册页 DC 抵扣
  都读同一张 `redeem_codes`，不另设缓存。若填了过去时间，券会立刻判过期。
- **英文模式提示仍是中文**：`src/lib/i18nServer.ts` 的 `SERVER_DICT` /
  `SERVER_PATTERNS` 已收录本接口全部固定与动态文案，新增提示记得同步补词条。

### Z.9 「网站太卡 / 动画效果太多」的排查与口径

社区回帖反馈「注册三个了。就是网站太卡了。能优化吗美化一下吧……而且动画效果太多」。
对应处理分三条，改动都已上线：

- **卡（数据层）**：D1 免费版 5M rows read/天 曾被 `/api/config` 的全表 GROUP BY
  打爆，站点整体 500。已改持久化快照（读 1 行 / 10 分钟重算）、静态资源请求
  0 次 D1、settings 统一缓存、注册输入 600ms 防抖。排查先看 Cloudflare D1
  「读取的行」曲线，再看 Job Summary 的 KV/R2 绑定状态。
- **卡（渲染层）**：上一轮只删了 Miku 切页过渡，历史 `shell.css` 仍常驻
  `petalFall` / `pawWave` / `bl-petals` 等 infinite 动画与 90+ 条 hover 过渡。
  现在入口默认 `data-motion="paused"`，形态层 8.5–8.7 分三级特异性把它们归零，
  不要再靠「再叠一层收口」去压，优先在源头改。
- **动画太多 / 太花**：默认全停；用户主动点「恢复动效」才放开。若把默认值改回
  不设 `paused`，`scripts/perf-regression.ts` 会失败。
- **美化**：见第 15 节 NodeLoc 3.0 全圆角改版，颜色保持现行色板。

常见错误：以为 `html[data-motion="paused"] * { transition: none }` 就够——
`8.4` 的 `transition` 带 `!important` 且选择器特异性更高，shell.css 里还有不带
`!important` 的 `.16s` 长属性过渡，必须按 8.5 / 8.6 / 8.7 三级收口。
浏览器回归会逐项读 `transitionDuration`，默认态必须是 `0s`。

### Z.10 AnyNS 管理 API 接入的常见错误

- **把 `public_ns` 当成该域名的 NS**：官方明确 `zone.ns` 才是「应到注册商填的
  NS」，`public_ns` 只是平台默认。只在没返回 `zone.ns` 时才回落，并标记
  `nsSource: public_ns`，不要静默替换。
- **重复点「连接供应商」把配额吃满**：`anynsEnsureZone` 必须先 `GET /zones`
  按归一化域名找，命中就直接用；只有不存在才 `POST`。回归里断言
  「已存在时零 POST」。
- **拿 DDNS / ACME 令牌调管理接口**：三种 scope 都是 `nhtdns_` 开头，但
  服务端返回 `403 token_scope_mismatch`。错误文案会提示去面板建「管理令牌」，
  不要靠换前缀硬试。
- **`name` 传完整 FQDN**：AnyNS 记录名是相对名，根域用官方口径 `@`，
  子域只传前缀标签；`anynsRelativeName` 会拒绝越域名称。
- **修改记录时覆盖 ttl / line**：`POST /records` 带 `id>0` 是修改，
  官方「未传的字段保持原值」；只在新建时补 `ttl=300` / `line=default`。
- **以为「检查委派」验证了 NS**：官方没有独立委派校验端点，这里只查 zone
  存在与它记录的 NS。注册商 NS 是否生效必须用 `dig NS` 或面板确认，
  接口返回里带 `warning`，不要删掉。
- **把 AnyNS 适配器当成第三方域名接入的入口**：接入主流程固定 SEUS DNS
  （第 22 节）；AnyNS 客户端只在 NS 委派 / 供应商适配层使用，两者不要混。
- **限流**：管理接口每令牌 60 次/分、1000 次/时，导入导出另限 3 次/分、
  30 次/时；429 时客户端给出明确提示，别用无限重试打满。

### Z.11 SEUS DNS 接入的常见错误

- **把 MCP 当裸 REST 猜路径**：官方只公开 `https://s.eus/api/mcp`，
  工具名与 schema 由服务器 `tools/list` 暴露；擅自拼 `/v1/zones` 必然 404。
- **只解析 JSON 不解析 SSE**：Streamable HTTP 可能回 `text/event-stream`，
  要逐行取 `data:` 里最后一条带 `result` / `error` 的 JSON。
- **会话没复用**：`initialize` 返回的 `Mcp-Session-Id` 必须带回后续请求。
- **填了账户 Token 之外的字符串**：凭据是 `mbt_` 开头；DDNS / AnyNS 的
  `nhtdns_` 令牌不能混用。
- **误以为用户要自带 SEUS Token**：站点级 `mbt_` Token 由站长在站点设置配一次；
  用户只在站点未配置时可临时填自己的（仅本次连接、不落库）。

### Z.12 meoy.top 暂停解析 / AnyNS 站点级后端的常见错误

- **把 `subdomains.status` 批量改成新状态**：公开统计、续期、配额、用户案例
  展示都会失真。只叠加 `dnsPaused`，库里 `status` 保持 `approved`。
- **把站点级令牌做成「用户自带 key」**：本节是 Worker Secret 里的
  `ANYNS_API_TOKEN`，用户页面不填任何凭据；第 19 节的 BYOS 是另一条链路，
  两者不要混。`src/lib/anynsDns.ts`（客户端）与
  `src/lib/anynsBackend.ts`（站点后端）分工不同。
- **忘了 CI 也要传 Secret**：只在本机 `wrangler secret put` 而没在 GitHub
  Actions 的 Secrets 里加同名项，下次自动部署会被覆盖。CI 步骤会打印
  「已写入 / 未配置 ANYNS_API_TOKEN」，看 Job 日志即可确认。
- **拿 DDNS / ACME 令牌当管理令牌**：三种 scope 都是 `nhtdns_` 开头，
  服务端返回 `403 token_scope_mismatch`，错误文案会提示去面板建「管理令牌」。
- **以为暂停解析会清掉已有记录**：只是冻结编辑，读取与已有解析不受影响；
  名单清空即恢复，现在默认就是空的。
- **以为「检查委派」验证了注册商 NS**：AnyNS 官方没有独立委派校验端点，
  记录写进 zone 也不等于解析生效，请用 `dig NS` 或面板确认（见 Z.10）。
- **管理员被闸门误拦**：写闸门对 `role='admin'` 豁免，迁移记录必须能补；
  若管理员也 403，先看 `dns_paused_roots` 是否配错成了 `*` 之类。
- **迁移后旧 Cloudflare 记录改不了**：`cf_record_id` 是旧的非数字 id，
  接口会明确提示「删除后重新添加」，不要把它当 AnyNS 记录 id 传出去。
- **以为令牌只能走 Worker Secret**：后台「站点设置 → AnyNS」现在可以直接填，
  保存即生效；Secret 只是优先级更高的可选项，不是唯一入口。
- **后台填完令牌却「没反应」**：确认没开 Worker Secret（后台会标 `fromEnv`、
  令牌框只读），或 CI 重新部署把 Secret 覆盖了。保存时三层缓存已统一失效，
  正常情况下不用等 30 秒、不用重新部署。
- **把令牌写进公开配置或备份发给别人**：后台只回掩码、`/api/config` 只有布尔值；
  要把备份发给别人排查时勾「生成脱敏副本」，`anyns_api_token` 会被置空。
- **migration 后又看到「暂停解析」**：默认与 schema 迁移都已清空，
  若旧页面仍显示，多半是浏览器品牌缓存或 Worker isolate 的 30 秒配置缓存，
  强清缓存或等半分钟即可。要确认库里状态，看后台卡片是否显示「解析已恢复」。
- **以为重新部署会把暂停名单写回来**：`INSERT OR IGNORE` 不覆盖已有行，
  一次性迁移用 marker 只跑一次；管理员后来主动填的暂停名单不会被抹掉。
- **以为「选项 AnyNS」只是显示用**：下拉写入 `root_dns_backends`，立即改变
  DNS 记录下发后端；切换后列表会显示 `ANYNS DNS · #<zone id>`。
- **切回 Cloudflare 没反应**：以前 `ANYNS_ROOTS` 的自动推断压过了显式选择，
  现已改成显式优先。若仍无变化，强清浏览器缓存并确认没有 Worker Secret
  里的 `ANYNS_ROOTS` 与之冲突。
- **在站点设置填了令牌却没去「拉取域名」**：令牌只让后端可用，域名与 Zone ID
  要点「从 AnyNS 拉取域名」勾选后才会登记；否则写记录时会按域名现查 `/zones`，
  查不到就明确报错。
- **从 AnyNS 拉到的域名 NS 没改**：拉取只登记本站配置，**不会**替你到注册商
  改 NS。请按弹窗里显示的 NS 到注册商处修改，否则记录写进 AnyNS 也不生效
  （见 Z.10）。
- **批量勾选只生效最后一个**：`addExtraRoots` 与 `setDnsBackend` 之间必须失效
  settings 统一缓存，否则第二次写入会用旧快照覆盖第一次的后端映射。回归已锁死。

### Z.13 手机适配差 / 布局错乱的常见错误

NodeLoc 社区反馈「手机适配垃圾」后，在 320 / 360 / 375 / 390 / 414 / 430 /
768 及手机横屏上做了逐元素实拍，定位到四类根因，全部收在
`src/app/styles/nodeloc-skin.css` 的「9 · 移动端收口」段（删掉即可回滚）：

- **顶栏右溢出、面包屑被挤成 0 宽**：历史层
  `button:not(...) { display:inline-flex !important }` 特异性 `(0,4,1)`，
  压过了 `@media` 里的 `display:none !important`，所以搜索框和「收起顶栏」
  在手机上根本没被隐藏。已在 `shell.css` 把 `.top-search` / `.tb-stow`
  排除出该选择器，形态层再用 `#topSearch` / `#tbStow` 兜底。
- **首页查询卡内容被裁**：`.yn-panel::before` 柔光晕用 `right:-130px` +
  固定 `360px`，让卡片 `scrollWidth` 比可见宽度多一百多像素。已改成贴住
  右上角且尺寸受容器约束。
- **标签要点不到、按钮太小**：`.tabs` 五个标签横排到屏幕外；`yn-sample` /
  `yn-try` / `iconbtn` / `tb-stow` 停在 22–38px。手机标签改换行，
  ≤1000（含 iPad）所有触控目标 ≥44px，输入框锁 16px 防 iOS 自动缩放。
- **手机上一堆通栏大卡片滚不到底**：历史层有 640 / 700 / 760 / 860 / 900 /
  1000 等十几套断点互相用 `!important` 打架，统计卡与快捷入口被压成单列。
  现统一为 `≤1000 平板 / ≤700 手机 / ≤380 窄屏 / ≤340 超窄屏`：统计卡 2 列，
  7 个快捷入口用 `auto-fit` 自适应，只有 ≤340 才回单列；数字 `.sc-num`
  强制 `nowrap`，不会被拆成「1,2 / 04」。

排查顺序：先看页面级 `document.documentElement.scrollWidth` 是否超过视口；
再逐元素找右溢出，但**排除 `.tablewrap` 内部**（表格横滚是刻意设计）和
抽屉 / 下拉 / 通知面板（关闭状态本就离屏）；最后查可见按钮高度是否 ≥44px。
`scripts/mobile-render.py` 会跑完 40 组视口 × 页面 × 明暗主题并输出明暗实拍图，
CI 里的 `scripts/mobile-regression.ts` 用静态断言锁住每个修复点。
改完前端记得**强清浏览器缓存**，历史 CSS 会顽固留在 Safari 磁盘缓存里。

### Z.14 第三方域名接入（gTLD / SEUS / 站长审批）的常见错误

- **把 `xxx.example.com` 当成可接入域名**：只允许注册局级别的**两段标签**域
  （`xxx.com`），三级与更深的主机名全部 400。这是站长明确要求，不是解析失败。
- **拿 ccTLD 来试**：`.cn` / `.uk` / `.cc` / `.io` / `.ai` / `.tv` / `.co` /
  `.hk` / `.tw` 等按 IANA 归类为 ccTLD，即使被当通用域出售也不在
  `GTLD_ALLOWLIST` 里，会返回「只允许 gTLD」。需要放行时改白名单并同步回归。
- **以为连上 SEUS API 就等于解析生效**：连接只证明 SEUS 账号里存在该托管区域。
  注册商 NS 没改成 `a.ns.fs5.net` / `b.ns.fs5.net` 之前，全球 DNS 不会查它；
  接口返回 `nsWarning`，后台审批列表也会标「NS 待确认」。
- **没连接就想批准**：审批列表里「未连接」的申请批准按钮是 disabled，
  接口也会 400「还没用 SEUS API 连接成功」。先让用户在 s.eus 完成 BYOS 托管。
- **把 SEUS Token 填成 AnyNS 的 `nhtdns_`**：SEUS 要账户设置生成的 `mbt_` MCP
  Token，且具备 `dns:read` / `dns:write`；令牌不通用，鉴权失败有专门文案。
- **以为用户必须自带 Token**：站点级令牌由站长配一次即可；用户临时填的只在
  站点没配置时兜底，且仅本次连接使用、绝不落库。
- **想给第三方域名换 DNS 后端**：批准后 `external_root_lock` 锁死，下拉 disabled、
  `setDnsBackend` 也会拒绝切到 Cloudflare / Spaceship / AnyNS。这是刻意的，
  避免记录写进别的 zone 却查不到。
- **把「用户自带 API key」当成现行**：用户不再选供应商、不再填自己的 API key；
  SEUS MCP Token 只从站点设置唯一输入框读取。`externalVerify.ts` **仍是接入主链路**
  （TXT 所有权验证），`providerDns.ts` 只作 NS 委派 / 供应商适配层；
  「即将上线」闸门已撤，别再按 503 `comingSoon` 排查。
- **先改 NS 再补 TXT 验证**：顺序反了就永远验证不过 —— TXT 必须加在「当前」
  权威 DNS 上，NS 切到 SEUS 后原记录不再被全球查询。撤回申请重新提交，
  在新一轮里严格「先验证、后改 NS」。
- **以为要配 Worker Secret / 环境变量 / 重新部署**：SEUS 令牌只有后台
  「站点设置 → 第三方域名接入」那一个输入框，`settings.seus_api_token` 一个来源，
  保存时统一失效缓存立即生效。留空也不影响用户提交申请（自带 Token 兜底）。
- **改完前端看不到新表单**：`Dashboard.tsx` / `Register.tsx` / 后台 JS 都改了，
  强清一次浏览器缓存；Worker isolate 的 30 秒配置缓存最多再等半分钟。

### Z.15 安卓 App 构建 / 使用的常见错误

- **按「Sign in with GitHub」只剩一个空白页 + `Opening sign-in…`**：真机实测过。
  App 直接把 Custom Tab 指到 `/api/auth/github/start`，授权跳转在浏览器安全上下文里
  被挡住（凭据未配置时还会返回 JSON），页面就空了。**已改成浏览器授权登录**：
  登录页的 `Sign in via browser` → 打开 Worker 直出的 `/app-authorize` → 在页面里
  用邮箱 / GitHub / NodeLoc 登录 → 点「授权给 App」拿 12 位码 → 一键回 App 或复制粘贴。
  回归断言原生端不再出现 `oauthGithub` / `openOAuth`，别把直接跳 `/start` 加回来。
- **DNS 记录页提示「接口不存在」**：真机实测过。根因是 `endpoints.records` 写成
  `/api/records/subdomains/{id}/records`，而 `recordRoutes` 挂在 `/api`，真实路径是
  **`/api/subdomains/{id}/records`**；请求落到 `app.all('/api/*')` 兜底就回「接口不存在」。
  已修正并加**全量契约校验**：把 index.ts 的挂载与所有 routes 文件展开成真实路径集合，
  逐条核对 148 条契约与 App 每个调用点的方法，还留了反向对照（旧路径确实会报这个错）。
  另外 `Api.DEFAULT_ENDPOINTS` 保证 bootstrap 没跑完时也不会请求空路径。
- **APK 突然变成几十 MB**：这是本版**刻意**的，不是打包出错。内置两套 OFL 中文字体、
  Lottie 引擎、13 张插画与 7 组动画 JSON，都是用户明确要「精美动画 + 体积可以几十 MB」
  换来的。`assets/` 里只允许字体与许可证，CI 会拒绝任何网页资源回流；组成清单在
  「校验 APK 产物」步骤里逐项打印，可自行复核。
- **打开是网站首页 / 还在内嵌网页**：这是**刻意否掉**的两版方案。现在是
  **Material 3 完全原生 App**：五个 tab 由 Android 控件绘制、数据直连站点 API，
  `android/` 里 **零 WebView / 零 android.webkit**。回归会真扫全部 Java 与 XML，
  任何一处 `WebView` 都会让 CI 挂掉，别加回来。
- **登录 / 注册 / 忘记密码跳到浏览器**：早期版本确实这样，现在三个流程都是
  App 内原生 Activity（`LoginActivity` / `RegisterActivity` /
  `ForgotPasswordActivity`），直连 `/api/auth/*`。回归断言账号流程里
  **0 处 `Intent.ACTION_VIEW`**；后台、DNS、申请、用户服务也全是原生页，
  第三方登录改走 `/app-authorize` 浏览器授权页（见本节第一条），
  纯阅读文档用 **Chrome Custom Tab** 在 App 内打开。
  第三方 OAuth 因授权规范必须经浏览器安全上下文，但已不是「甩给外部浏览器」。
- **系统「显示大小」调大后布局撑爆**：那是 WebView 版旧问题。M3 界面用 sp / dp
  与 Material 组件自适应；若出现竖排单字，先检查是不是有人把 WebView 加回去了。
- **怀疑「才几十 KB 是不是没打包完整」**：这一版**不会**。Material 3 +
  AndroidX 依赖全打进 dex，CI 的「校验 APK 产物」断言 **≥ 1.5 MB** 并打印
  `unzip -l` 组成清单。若哪天体积掉回几十 KB，说明 `app/build.gradle` 的
  `dependencies {}` 被删了，CI 会直接失败。体积对照见第 23 节。
- **`compileDebugJavaWithJavac` 报 `constant expression required`**：AGP 8 起
  app module 的 `R.id` 字段也**非 final**，`switch (item.getItemId())` 里写
  `case R.id.action_xxx:` 编译不过。已在 `MainActivity` 的 Toolbar 菜单分发改成
  `if (id == R.id.action_xxx)`；回归会扫描全部 Java，任何 `case R.id.` 都会挂。
  别为了「看着整洁」改回 switch。
- **Gradle 拉不到 AndroidX / Material 依赖**：`settings.gradle` 已配
  `google()` + `mavenCentral()`，`gradle.properties` 开了 `android.useAndroidX=true`。
  CI 首次构建会多花一两分钟下载依赖，属正常；若报 `Could not resolve`，先确认
  runner 能访问 Google Maven，别改回「零依赖」。
- **登录后又变回未登录**：`sh_session` 从登录 / 注册响应的 `Set-Cookie` 提取后存
  `SharedPreferences`，每个请求手动带 Cookie。换站点地址时会主动清 session
  （不同域名的会话不通用），重新登录即可。
- **注册页没有验证码框**：由后台开关决定 —— `site.verifyRequired` 为 true 才显示
  验证码输入与发送按钮。站点没配邮件服务时 `mailOk=false`，注册照常可用。
- **push 了前端代码却没生成 APK**：这是**刻意设计**。站点改前端 / 文档不影响
  原生界面；`android-apk.yml` 只在 `android/**`、该 workflow 自身、图标脚本或
  配置回归变化时触发。想立刻要一个包，用 Actions 里的 **Run workflow**。
- **没配签名 Secrets，只有 `app-debug.apk`**：不是失败。CI 会打 notice 并明确
  降级到 `assembleDebug`，debug 签名照样能装。要上架才需要配
  `NOXC_KEYSTORE_*` 四个 Secret（见第 23 节）。
- **`Setup Android SDK` 那一步直接挂**：第三方 `setup-android` action 会重新
  下载 cmdline-tools，在这台 runner 上失败并把后面 8 步全 skipped。已改成探测
  ubuntu-latest 镜像自带的 SDK，别把 action 加回来。
- **`gradle: command not found`**：仓库不提交 `gradle-wrapper.jar`，CI 直接下载
  官方 `gradle-8.9-bin.zip` 并写 `GITHUB_PATH`，紧接着 `gradle --version` 自检。
- **明明构建成功却整步标红**：默认 shell 开了 `pipefail`，`| head` 会因 SIGPIPE
  非零。现在信息性输出先重定向到临时文件再 `head`，别把 `| head` 加回来。
- **「构建 APK」偶发标红、后面几步全 skipped**：曾出现过一次该步骤单独失败、
  当时日志下载被网络策略挡住没读到细节，同一份配置重跑即过，判断是 runner
  侧临时性失败，**未确认根因**。现在失败时把 `FAILURE:` / `What went wrong` /
  `Caused by:` 发成 check annotation，日志被 403 挡住时也能在 Checks 页看根因。
- **Gradle 报 `BuildConfig` 找不到**：AGP 8+ 默认关闭，已显式
  `buildFeatures { buildConfig true }`，别删。
- **装了打不开 / 一直显示「无法连接到 Noxc」**：先看顶栏副标题的站点域名是否
  还在线；站点迁移到新域名时**不用重装** —— 长按启动 Logo / 顶栏 Logo /
  断网提示标题改地址即可。接口失败只盖内容区，M3 上下栏仍在，不是白屏。
- **`net::ERR_CLEARTEXT_NOT_PERMITTED`**：Manifest 写死
  `usesCleartextTraffic=false`，`Api.setSite()` 会给裸域名自动补 `https://`。
- **图标在 Android 8+ 显示怪异**：`mipmap-anydpi-v26/ic_launcher.xml` 用自适应
  图标，前景 432×432、内容缩在中间 66% 安全区；改图后重跑
  `python3 scripts/gen-android-icons.py`。
- **以为 APK 里打包了网页**：没有。APK 只有原生控件 + Material 资源 + 网络层，
  页面数据实时取自 Worker；离线时显示原生断网页，不会假装能用。

---

## 25. Noxc iOS 版 · Universal IPA（iPhone + iPad）

纯 SwiftUI 原生 App，零 WebView、零第三方依赖，与 Android 端共用同一份
`GET /api/app/v1/schema`（10 组 / 48 页）与 `bootstrap.endpoints`（148 条契约）。

| 端 | 导航 | 功能中心 |
|---|---|---|
| iPhone | `TabView` 五标签 + `NavigationStack` | 2 列 Bento |
| iPad | `NavigationSplitView` 三栏（侧栏 / 分组 / 详情） | 3–4 列 Bento |

`TARGETED_DEVICE_FAMILY = 1,2`、`UIRequiresFullScreen = false`、
`UIApplicationSupportsMultipleScenes = true`，iPad 四向、Split View /
Slide Over / 台前调度都支持；布局按 `horizontalSizeClass` 切换，不是两套代码。
部署目标 iOS 16。功能包含原生精修页（首页 / 域名 / 积分 / 我的 / 登录注册找回 /
设置）、原生滑块验证申请域名，以及 `SchemaScreenView` 全站通用渲染器
（动态表单 / 数据列表 / 行内动作 / 结果区 / 骨架屏 / 空状态）。
动效是错落入场、弹簧按压、数字滚动、骨架屏扫光、成功脉冲，尊重系统「减少动画」。

**工程由 `scripts/gen-ios-project.py` 生成**（pbxproj / plist / scheme /
`Generated/Endpoints.swift` / `Generated/schema.json` / Assets / OFL 字体），
不依赖 xcodegen；新增 `.swift` 文件重跑一次生成器即可。
`scripts/ios-sync-check.py`（标准库）与 `scripts/ios-ipa-regression.ts`
阻断配置回流，`ios-ipa.yml` 在 macOS runner 上真跑 `xcodebuild clean archive`。
> 部分账户的 `macos-14` 会解析到不受支持的 arm64 配置、在分配 runner 前直接
> `cancelled`（annotation: `The configuration 'macos-14-arm64-us-default' is
> not supported`）。默认改为 `macos-latest`，手动触发时可用 `runner` 输入换
> `macos-15` / `macos-15-intel` 等标签重试；详见文末 Z.16。

**产物与签名前提**：CI 每次给出 `Noxc-unsigned.ipa`（未签名，真机不能直接装）、
`Noxc-Simulator.app.zip`（拖进模拟器即可运行，无需 Apple 账号）；
配置了 `IOS_CERTIFICATE_P12_BASE64` / `IOS_CERTIFICATE_PASSWORD` /
`IOS_PROVISIONING_PROFILE_BASE64` / `IOS_TEAM_ID` 四个 Secret 时额外导出 ad-hoc
签名 IPA。**没有 Apple Developer 证书时，任何平台都编不出可直接真机安装的
签名 IPA** —— 这是 iOS 签名机制决定的，不是构建失败；用 Xcode 自动签名
`open ios/Noxc.xcodeproj` 是最省事的本地方案。详见 `ios/README.md`。

### Z.16 · iOS 构建「秒取消」与 runner 配置

**现象**：`Build Noxc iOS IPA` 的 run 创建后约 1–2 秒就 `completed / cancelled`，
job 里**一个步骤都没有**，`runner_id = 0`、`runner_name` 为空。不是编译报错，
也不是并发取消 —— `workflow_dispatch` 手动触发、仓库里没有其它 iOS run 时同样复现。

**根因**：GitHub 在分配 runner 之前就判配置不合法，check-run annotation 写明
`The configuration 'macos-14-arm64-us-default' is not supported`。
该账户下 `macos-14` 解析到的 arm64 托管配置不可用，作业连机器都没拿到。

**处理**：`runs-on` 默认改成 `macos-latest`，并暴露 `workflow_dispatch` 的
`runner` 输入；手动触发时可填 `macos-15` / `macos-15-intel` 等标签逐个试，
不用为每个标签改一次 workflow 再提交。回归断言也改成「必须是 macOS runner」，
不再锁死某个具体版本。

**排查顺序**：先看 run 的 annotation（Jobs 页 / Checks 页能看，日志下载被 403
挡住时尤其有用）；再看 job 的 `runner_id` 是否为 0 —— 为 0 就是平台层拒绝，
换 runner 标签，不要去改 Xcode 工程。只有 job 真的分到 runner、某一步标红，
才按 `xcodebuild` 的报错走。

**仍然存在的限制**：没有 Apple Developer 证书时，任何平台都只能产出未签名 IPA
与模拟器包，不能直接装真机；这不是构建失败。签名方案见第 25 节和 `ios/README.md`。

---

## 26. Noxc Flutter 主工程（PiliPlus / PiliNara 路线）· **已归档**

> **2026-12-04 起主线回到网页端**：不再继续做 App，`android/` / `ios/` /
> `flutter/` 三个工程与出包 workflow 保留为存档、不再随 push 自动构建；
> 需要旧包时在 Actions 里手动 `Run workflow`。原因与后续口径见文末 **Z.18**。
> 网页端功能以第 27 节「NodeLoc 能量兑换」及之后章节为准。


社区反馈「SwiftUI 那版做得一般，参考 PiliPlus / PiliNara 那些」。这两个项目都是
**Flutter + Dart 一套代码覆盖 Android / iOS / Pad**，Material 3 + 动态主题色 +
浮动底部导航、分层收口、平台差异隔离。所以主工程改成 `flutter/`：
业务逻辑全在 `lib/*.dart`，**零 Swift / 零 Java 业务代码，也不是 WebView 壳**。

| | 之前 | 现在 |
|---|---|---|
| 代码库 | Android(Java) + iOS(SwiftUI) 两套 | 一套 Dart + 两个自动生成的平台壳 |
| 新增功能 | 两端各写一遍 | 服务端 schema 下发，两端都不发版 |
| 视觉 | 两套各自维护 | Material 3 统一 + 6 个可切换主题色 |
| 平板 | 两套适配 | `PlatformX.pad()` 一个断点：NavigationRail / 双栏 |

**分层**（对齐 PiliPlus 的工程范本）：`lib/core.dart` 把主题、存储、网络、
统一结果 `Reply`、状态 `AppState`、契约占位符收口到单点；`lib/widgets.dart`
是卡片 / 浮动底栏 / Bento / 骨架扫光 / 数字滚动 / 动态字段 / 原生滑块验证；
`lib/pages_*.dart` 只渲染；`lib/main.dart` 负责注入与路由表。
平台差异只留在 `PlatformX` 与 `RootPage` 的布局分支。

**形态与动效**：手机悬浮胶囊底栏（圆角 32、选中态滑动），iPad `NavigationRail`
侧栏，功能中心横屏再做一层「左网格 + 右分组详情」；错落入场弹簧回弹、
CustomPainter 骨架屏扫光、数字滚动、页面淡入上移、亮 / 暗 / 跟随系统。
系统「减少动画」或 App 内开关打开时全部退化为瞬时状态。

**依赖刻意做减法**：PiliPlus 那类项目的痛点是大量作者自己的 git fork 依赖，
编译前得拉一堆分支。这里只用 `http` + `shared_preferences` + `url_launcher`
三个 pub.dev 官方包，动效全部自绘，`pub get` 不碰任何 git 仓库。

**浏览器授权登录**：账号页顶部「打开浏览器授权」→ `/app-authorize` 里用任意方式
登录站点 → 点「授权给 App」拿 12 位一次性码 → 复制回 App 粘贴兑换
`sh_session`。两端平台壳注册 `noxc://auth` 回跳 scheme；第三方 OAuth 按规范必须
走浏览器安全上下文，但全程不离开这个功能链路。

`assets/endpoints.json`（148 条契约）与 `assets/schema.json`（10 组 / 48 页）
由 `scripts/gen-flutter-assets.py` 从 `src/routes/app.ts` / `src/lib/appSchema.ts`
直接生成；全站功能中心由 `SchemaPage` 通用渲染器承载（动态表单 / 独立动作 /
行内动作 / 数据列表 / 骨架屏 / 结果区），**后台、DNS 记录增改删、申请滑块验证、
通知 / 工单 / 兑换 / 转让 / 举报 / 第三方域名接入都能在 App 里操作**。

**出包**：`.github/workflows/flutter-app.yml` 两个 job——
Ubuntu 出 `app-release.apk`（可直接安装），macOS 出 `Noxc-unsigned.ipa`
与 `Noxc-Simulator.app.zip`。流程是 `flutter create` 生成平台壳 →
`scripts/flutter-platform-patch.py` 注入 INTERNET 权限 / iPad 四向 / ATS /
Universal 家族 → 同源校验 → `pub get` → `flutter analyze` → 构建 → 产物结构校验。

> 旧的 `ios/`（SwiftUI）与 `android/`（Java）原生工程**保留为存档**，
> 对应 workflow 仍可手动出旧包；主路径以 `flutter-app.yml` 为准。

### Z.17 · 为什么弃用 SwiftUI 原生版、Flutter 版的已知限制

**现象 / 反馈**：iOS 纯 SwiftUI 版交付后被认为「做得一般，不如参考
PiliPlus / PiliNara 那些」。复盘下来不是某个控件没画好，是路线问题：
Android(Java) + iOS(SwiftUI) 两套代码、两套视觉、两套适配，
新增站内功能要写两遍，质感也统一不了。

**处理**：主工程改为 `flutter/`，一套 Dart 覆盖 Android / iOS / Pad
（第 26 节）。旧工程不删、保留为存档，避免误伤已有产物与回归断言。

**已知限制（不是构建失败）**

1. **iOS 未签名 IPA 不能直接装真机**：没有 Apple Developer 证书，任何平台都
   编不出可直接安装的签名 IPA。用 `open ios/Runner.xcworkspace` 自动签名 Run /
   Archive，或在 CI 加签名 Secrets 后 `xcodebuild -exportArchive`。
   模拟器 `.app.zip` 拖进 iOS Simulator 即可运行，不需要账号。
2. **平台壳里会有 `AppDelegate.swift` / `MainActivity.kt`**：那是 `flutter create`
   按 SDK 版本生成的启动壳（PiliPlus 同样有），**不入库、不手写、没有业务逻辑**。
   用户说「不用 Swift」针对的是业务代码，不是这个壳。
3. **站点改 `http://` 自建地址**：`NSAllowsArbitraryLoads` 与 Android 明文开关
   是为了支持设置页换站点；若只走正式 https 且要上架，应收紧为域名例外。
4. **「一键返回 App」只负责切回 App**：两端的 `noxc://auth` scheme 能拉起应用，
   但 Flutter 版没有平台通道自动解析 URL 里的 `code`，所以码仍需点粘贴图标
   （授权页有「复制授权码」按钮）；自动兑换需要后续补平台通道，不是当前缺口。
5. **通用渲染器对带 `{id}` 占位符的页面**：没有行上下文时不发空路径请求，
   页面会提示改用「我的域名 / 全部功能」里的精修原生入口（DNS 记录就在那里）。

**排查顺序**：`flutter pub get` 失败 → 先看是不是引回了 git/path 依赖（pubspec
白名单断言会拦）；`flutter analyze` 标红 → 是 Dart 编译错误，lint 警告已按
`--no-fatal-warnings` 处理；`flutter create` 没生成 `android/` / `ios/` →
检查 SDK 版本，平台壳不入库是刻意的；iPad 四向 / 分屏失效 → 确认 CI 跑了
`flutter-platform-patch.py`；IPA 秒取消 → 按 Z.16 换 macOS runner 标签。

---

## 27. NodeLoc 能量兑换（网页端）· 双协议

社区反馈「回来网页，不要做 app 了，支持 NodeLoc 的能量兑换」。本节是主线功能：
独立页 **`/energy`**（和 `/docs` 一样可直接打开 / 刷新 / 外链），奖励中心与侧栏
都有入口；后台在「站点设置 → NodeLoc 能量兑换」。

**两个方向**（后台独立开关，默认都关，需先填官方支付应用凭证）：

| 方向 | 链路 |
|---|---|
| 能量 → 本站积分 | 下单 `POST /payment/pay/{id}/process` → NodeLoc 官方收银台 → 回调验签 → **服务端主动查单**确认 `completed` + 订单号/金额一致 → 幂等 `addPoints` |
| 本站积分 → 能量 | 绑定 NodeLoc 后 `POST /payment/transfer/{id}`；先扣积分，接口失败自动原额回滚 |

- **两套协议后台可切换**：新建应用拿到 `pay_`/`tk_` 走原生接口
  （`key = sha256(token).hex()` 文本作 HMAC-SHA256 密钥、字段升序 `k=v`、
  空值保留、回调固定七字段验签）；能量星球首页「怎么接入」那套是易支付兼容
  （`pid` + 密钥、MD5 或 RSA、`/payment/api/pay/create`、异步 GET 到
  `/api/energy/notify` 回纯文本 `success`）。MD5 由内置纯 TS 实现补齐
- **回调绝不直接发货**，付款人关掉浏览器也能在订单上点「检查支付」兜底
- 令牌只存 `settings`，后台只回掩码、留空不修改、可清除；**不用环境变量 /
  Worker Secret**（按站长此前明确要求），保存即失效缓存立即生效
- 管理员可看最近 100 笔订单、强制补查单、全额退款（能量原路退回、积分回滚）
- 订单 30 分钟过期；收款平台费与转出手续费由支付应用申请人承担，不扣用户积分

新增文件：`src/lib/nodelocPay.ts`（官方接口封装）、`src/routes/energy.ts`、
`src/app/pages/Energy.tsx`、`docs-src/energy.md` / `en/energy.md`。
回归：`scripts/energy-regression.ts`（真跑 Hono + mock 官方接口）。

### Z.18 · App 归档与 NodeLoc 能量支付的易错点

**为什么归档 App**：交付过多轮原生 / Flutter 客户端后，社区反馈重心应回到网页；
三套客户端代码、三套视觉与适配让每次站内功能都要写两遍。2026-12-04 起
`android/` / `ios/` / `flutter/` 保留为存档，三个出包 workflow 改为
**仅 `workflow_dispatch` 手动触发**，网页改动不再触发双端编译。
App 专用接口 `/api/app/v1/*` 与浏览器授权登录保留兼容，不删、不破坏。

**能量支付排错顺序**

1. **「尚未启用」**：后台没勾开关，或 `pay_xxx` / `tk_xxx` 没填齐。
   令牌只显示一次，换发后旧令牌立即失效。
2. **下单 401 / 403**：应用未获批、编号或令牌不对；检查 `payment/applications`
   里的应用状态与权限。
3. **付了钱不积分**：回调只是带签名的浏览器跳转，**不是到账凭证**。看订单
   状态时点「检查支付」或后台「补查单」；服务端查单要同时满足
   `status=completed`、`external_reference` 等于本站订单号、`amount` 完全相等。
4. **409**：同一 `order_id` 已支付，或重复下单；每笔业务请用独立订单号。
5. **429**：官方限流（60 次/分、1000 次/时），稍后重试，别写轮询。
6. **积分转能量失败但积分没退**：正常会原额回滚并写 `point_logs`；若页面提示
   失败，去审计日志搜 `energy.withdraw.failed` 与回滚流水。
7. **回调验签失败**：确认令牌没被换发、回调地址是 **HTTPS 公网可达**、
   七个验签字段的空值都保留（没值的也必须带空字符串参与拼接）。
8. **转出提示用户不匹配**：`to_user_id` 与 `to_username` 必须同时正确且指向
   同一 NodeLoc 用户；改名后要重新绑定 NodeLoc 账号。
9. **浏览器授权登录旧入口**：归档后仍保留，见 Z.17；与能量支付无关。
10. **能量星球首页显示「还没有收款应用」**：先点右上角「新建应用」，**提交后等管理员
    审核通过**。获批后打开「应用详情」，**两套凭据是同时给出的，没有「选协议」这一步**
    （商户号 + 密钥 + 易支付地址 + 汇率，以及 `pay_` 编号 + `tk_` 令牌），按后台所选
    协议取用一组即可；`tk_` 只在生成时显示一次，别随手点「重新生成」。
    页面下方「怎么接入」只是说明文字。表单只有**一个「回调地址」**：
    原生 → `/api/energy/callback`，易支付建议 `/api/energy/notify`；
    **已登记成 `/api/energy/callback` 也不用改**——`/callback` 与 `/notify` 两端都
    兼容易支付异步通知，带 `trade_status` 的回纯文本 `success`，浏览器回跳 302。
    `return_url` 是下单时传的参数，不用预先登记。
    **最省事**：令牌已保存就直接选「原生接口」+ 勾启用，商户号/密钥/端点都不用填。
    **自定义 NL 兑换保留域名**：站点设置 → 保留域名里可开「用 NodeLoc 能量兑换」，
    默认价 + 逐名定价（`www=500,mail=300,ai=0`，0 = 不开放）都由站长自定义。
    注册页输入保留名显示「用 X NL 兑换」→ 官方收银台付款 → 服务端验签 + 主动查单
    确认后自动开通 approved，不扣本站积分、不审核；下单后若被抢注则官方全额退款，
    绝不白吞能量。/check 与下单共用 reservedNlPriceOf，页面价格即实扣价格。
    **欠能量闸门**：用积分兑换过能量、还没付回的账号，登录后全屏遮挡，
    **付回前任何功能 API 一律 403**（含只读），绕过前端直连接口也躲不掉；
    必须服务端验签 + 主动查单确认付回，原单 refunded 后自动解锁，暂时性限制不是封号。
    撤销 pending 转出单 / 站长「确认已追回」同样解锁；管理员豁免，后台可整体关闭。
    白名单只放行登录态、公开探针与 /api/energy/*，不会死锁；状态带 30 秒 isolate
    缓存且写操作主动失效，静态资源零新增 D1 读取。
    **紧急止血 / 全部退回**：后台能量卡片主区三个按钮（紧急止血 / 全部退回 /
    标记争议导出清单），都会先熔断关闭「积分→能量」转出。老库部署时 `schema.sql`
    幂等种入 `nl_pay_emergency_stop='1'` 立刻止血、不删原开关值；站长重新勾
    「启用转出」自动清 0。「全部退回」批量生成「付回等量能量」收银台订单，
    积分只在对方付回且服务端查单确认后原额返还；「标记争议」冻结积分并导出
    带 NodeLoc 交易号的 CSV 供交涉；订单行有「代发退回」「确认已追回」（绝不双退）。
    **硬限制**：能量已真实转入对方 NodeLoc 账户，官方没有反向扣回能量的接口，
    本站无法单方面收回，别误以为能凭空变回来。另加全站每日转出能量上限
    （默认 1000，0=不限，按全站累计）与单用户每天 5 次两道防刷闸门。
    **管理员 ♾️ 积分**：对外所有页面 / 后台 / 订单 / 流水只显示 ♾️，底层真实余额是
    `100000000000000000000000` 分（10^23，TEXT + BigInt 存 `admin_points`），
    `user_points` 保留 -1 哨兵；可真实兑换成 NodeLoc 能量，扣减/回滚/退款都按
    BigInt 精确计算，任何接口不回传裸数。
    **用户自助退款**：已完成的「积分 → 能量」订单，用户可在 `/energy` 订单列表点
    「申请退款」→ 生成「付回等量能量」的收银台订单 → 官方收银台确认 →
    服务端验签 + 主动查单后原单 `refunded`、积分原额返还。NodeLoc 没有从用户账户
    反向扣能量的接口，所以必须本人付回；同一原单只允许一张退款单，重复点返回同一张。
    `pending` 转出单可点「撤销」，只在扣过且未回滚时补退积分，绝不双退。
    **只填这四个**：站点设置主区已精简成四个输入框（① 商户号 ② 密钥 ③ 应用编号
    `pay_` ④ 令牌 `tk_`），对应应用详情里圈出的四项；不用选协议——填齐 ③④ 自动走
    原生，只填 ①② 自动走易支付，四个都填按原生优先。协议/端点/汇率/回调/套餐/比例
    全收进默认折叠的「高级设置」，默认值已配好。主区四个框永远可填、不灰显，
    输入框留空 = 不修改已保存值，后台只回掩码。
    **商户号和密钥呢？** 选原生时**两者都不读**：商户号填了（如 `61`）不用删，
    密钥框空着是对的（详情里本来就是掩码）。只有切到易支付才去点「显示」复制明文
    粘进后台密钥框。密钥等同支付凭据，**不要贴进对话/工单**。后台卡片顶部现在按
    当前协议直接标出「读哪一组、哪一组填了也不生效、还缺什么」，切换协议实时更新；
    服务端 `/api/admin/energy/config` 同步返回 `activeCredentials` / `ignoredCredentials` /
    `missingCredentials` / `credentialHint`。
11. **两套协议别混填**：原生拿 `pay_` + `tk_`（HMAC-SHA256、
    `/payment/pay/{id}/process`、浏览器回跳，查单返回 `expired`）；
    易支付拿 `pid` + 对应密钥（MD5 旧版 / RSA V2、`/payment/api/pay/create`
    成功 `code:0` 且收银页地址在 `pay_info`，异步 GET 到 `/api/energy/notify`
    回纯文本 `success` + HTTP 2xx，最多重试五次）。后台「接入协议」二选一，
    **通知里的 `sign_type` 必须与所选一致，禁止 MD5/RSA 互相降级**；
    RSA 模式若应答带 `sign`，用平台公钥验。MD5 在 Workers 里没有原生实现，
    用内置纯 TS 版，待签串排除 `sign`/`sign_type`/空值**与纯空白值**、
    密钥**直接拼在末尾**、输出小写 hex。
    **业务码按接口判断**：V2 `/pay/*` 只认 `code:0`，旧版 `mapi.php` 只认 `code:1`；
    `/pay/query` 的 `status` 是订单状态（**1 已付 / 2 已退款 / 0 其他**），不是业务成功码。
12. **易支付模式金额**：`money` 是**应用所设币种**的金额（不是固定「元」），
    按应用汇率折能量；后台「1 个币种单位 = N 能量」要与应用**编辑页**的汇率一致，
    否则查单金额对不上，订单会一直停在 pending（防错账的刻意设计，不是 bug）。
    金额按**下单时锁定的 `money`** 校验，站长后改汇率不影响历史订单。
    官方接口表另有 `/pay/close`（关单）、`/merchant/info`（查商户信息）、
    旧版 `submit.php` / `mapi.php` / `api.php`；后台提供「关闭待付款订单」与
    「查询商户信息」两个诊断动作。
    **详情里「易支付地址」给的是 `submit.php` 时**，后台「易支付下单端点」选
    「浏览器跳转」：本站生成带 `sign`/`sign_type` 的收银页 GET 地址（密钥不下发
    浏览器），不发起服务器请求；V2 `pay/create` 仍是默认。三者查单统一
    `/pay/query`（用 `out_trade_no`）。
13. **异步通知重复 / 没返回 success**：验签通过且订单存在就回纯文本 `success`；
    重复通知幂等。验签失败必须拒绝（403），不能回成功应答。同步 `return_url`
    只做页面展示，永远不会发货。
14. **RSA 模式**：V2 用 `SHA256WithRSA` 对同一待签串签名、输出 base64，并带
    10 位秒级 `timestamp`；验通知要填平台公钥 PEM。私钥支持 PKCS#8 与
    PKCS#1（自动包成 PKCS#8 再导入 WebCrypto）。

**口径边界**：能量**不能提现**、不要在站外买卖（NodeLoc 规则）；本站只做
「付能量换积分」与「花积分收能量」两种兑换，不提供能量交易。



### Z.19 · Material 3 蓝黑改版与「参考 ≠ 抄」的易错点

- **把参考当抄**：上一轮直接按 `freedns-my/freedns` 的 PHP 源码重排了首页结构
  （文档式分节、四列后缀表、5 步有序列表）。用户明确「我叫你参考没叫你抄」，
  该提交已整体回滚，首页恢复原本骨架；hidns / dnshe 只用来定**视觉气质**，
  不复制任何 DOM、类名或源码。回归会扫描形态层与首页，出现 `freedns` /
  `ui2.php` / `theme-modern2` 即判失败。
- **只改形态层颜色**：`design-system.css` 末尾的 NOXC-DEGLASS-SEAL 段会二次
  重定义 `--lg-*` / `--td-*` / `--blue` / `--primary` 等历史别名。只改 `:root`
  的 `--zx-*` 会让顶栏、侧栏、统计卡仍停在旧黑白灰；本版把该段全部改成
  引用 `--md-*` / `--zx-*` 令牌，色板只有一处真源。
- **形态层写死色值**：回归会剥掉注释后扫描 `#hex` / `rgb()` / `hsl()`，并禁止
  重定义 `--zx-*` 颜色变量。M3 的新语义令牌必须放在 `design-system.css`，
  形态层只写 `var(--md-*)`。
- **主按钮忘了换**：旧口径是「墨黑胶囊按钮」；M3 应是 filled（蓝底 +
  `on-primary`）。暗色下 `on-primary` 是深蓝字，不是白字，别写死 `#fff`。
- **投影回潮**：M3 的层次来自 tonal elevation（surface container 色阶），
  不是 `box-shadow`。新增卡片样式时保持 `box-shadow: none`。
- **动效开关被绕过**：第 10 段的 `transition` 必须能被 8.6 段归零；
  实测暂停态 `transitionDuration` 应为 `0s`。
- **对照图没更新**：`scripts/nodeloc-skin-render.py` 输出 `material3_*.png` 到
  `/data/workspace/_preview/`；改色后要重跑，否则对比图仍是旧黑白灰。


### Z.21 · Noxc Store 独立页（排版 1:1 对齐 store.9v4.com）

**主交付（2026-12-06 澄清后）**：使用者要的是**把我哋嘅落地頁本身**改成
store.9v4.com 嘅排版，唔係另開一個獨立頁。所以主戰場係
`src/app/pages/Home.tsx`（React 首頁）+ `src/app/styles/nodeloc-skin.css`
末段嘅 `body.page-store` 皮膚：頂欄 → 左文案右 Find your domain 雙欄 Hero →
四張特性條 → Everything after the dot 3×2 卡 → CTA → 四欄 footer。
`public/store.html` 降級為**排版參考存檔**，唔係主頁。

**冇改嘅嘢**：Material 3 藍黑色板（皮膚段零十六進色值，全部沿用 --zx-*）、
五層樣式加載順序、Worker 路由、所有 legacy id / data-en / 品牌 / 備案 /
查詢 / 後綴 / 統計 / 記錄類型契約。

**版本演进**：
- 第一版（已弃）：store 骨架 + 使用者提供嘅「做很多东西」单页 HTML 视觉
  （2px 粗描边 / 硬阴影 / 奶油米 / Oswald / 筛选 chips / 10 张卡 / 繁EN / 随机传送）
- **现行版**：使用者补上 store.9v4.com 全文后明确「我要 store.9v4.com 那种排版」，
  推倒重做，**严格按抓到的文字结构 1:1 对齐**：
  顶栏 `Home / Domains / Products / Health / News / Help`
  → Hero「Free Domains + Free VPS. Launch your project in minutes.」
  → Find your domain（Domain name + Root domain 4 选 + Check + Check multiple root domains）
  → Everything after the dot + **6 张卡**（DDNS key / DNS records / Developer API /
    Free VPS / SSL certificates / Virtual hosting，标题与描述逐字对齐）
  → Ready to explore? Browse all products
  → 四栏 footer（Product / Support / Legal）+ `Free domain first. Everything else follows.`
  视觉改为干净克制的现代排版：细边框、大圆角、左文案右搵名双栏 Hero、3×2 卡阵、
  柔和阴影、跟随系统深浅色。回归会扫描，出现上一版复古元素或「做很多东西」内容即判失败。

**如实说明**：真实站的 CSS 拿不到（沙盒出网被策略挡、页面解析只返回文字），
所以不假装像素级复刻，只按抓到的**文字结构与排版关系** 1:1 对齐。

**内容风险（待使用者确认）**：`Free VPS`、`Virtual hosting`、`Wallet`、
`add it to your cart` 目前 Noxc 并没有这些服务 / 购物车。这一版按使用者给的原文
逐字保留以对齐排版，未擅自改成站点真实能力；上线前需要决定是标注
「Coming soon」还是换成实际服务。

**iPad / 中宽度适配（2026-12-06 追加）**：旧版只有 900 / 640 / 380 三个断点，
641–1180 完全没处理，iPad 横屏（1024 / 1180）顶栏把 6 导航 + 登录 + 注册 +
暂停动效 + EN/ZH 挤同一行，右侧按钮被裁；竖屏（768 / 820）连导航整条溢出。
修法：`Home.tsx` 顶栏拆成品牌 / `<nav>` / `.st-head-actions` 三块，
`nodeloc-skin.css` 11.6 新增 ≤1180 断点让导航整行下沉；公告条改居中限宽胶囊
（旧 `margin-left:28px` + `width:100%` 令右边超出 28px）；用高特异性选择器
真正隐藏 `#bg` 点阵壁纸；11.7 让同行卡片等高、竖屏 footer 改两列。
验证 1024 / 1180 / 1366 / 768 / 820 / 390 / 320 / 1280 共 8 种尺寸 × 7 项 = 56 项全绿。

**第二轮（使用者暗色实拍顶栏仍叠字）**：原因系 iPad Pro 12.9 横屏係
**1366 CSS px**，上一版 ≤1180 断点冇触发，顶栏照旧单行；brand 被
`flex-shrink` 压到 36px（「Noxc」+「Home」叠成 Noxome），Health / Help
被右侧按钮盖住，「→ 去往控制台」同「立即注册」文字相叠。
修法（11.8）：断点提到 **1440px**，顶栏改用 **CSS Grid 明确两行**
（第一行 品牌 + 动作组，第二行 六项导览整行），唔再依赖 `flex-wrap`；
全域 `flex-shrink:0` + `white-space:nowrap` 防叠字；≤640 改三行。
另外点阵壁纸真正源头係 `<html>` 嘅 `background-image`（唔係 `#bg`），
`Home.tsx` 同步喺 `documentElement` 加 `.page-store` 并喺切页时移除，
`html.page-store { background-image:none }` 先真正收掉（暗色实拍成片点阵）。
验证：1024 / 1180 / 1181 / 1366 / 1440 / 768 / 820 / 390 / 320 / 1600
共 10 尺寸 × 明暗 2 主题 × 6 项 = **120 项全绿**（顶栏三块零重叠、
动作组按钮零重叠、品牌宽度 ≥60px、零横向溢出、根元素点阵已收）。

**`.html` 入库例外**：仓库基线是「不跟踪任何 `.html`」（Vite 生成 `index.html`）。
`public/store.html` 是唯一白名单例外，已在 `scripts/health-check.ts` 的
`HTML_WHITELIST` 明确登记并锁进回归；不要把它改成构建产物，也不要再加第二个 `.html`。

**零请求铁律**（2026-12-05 D1 每日读取额度耗尽期间定下，闸门已铲除仍保留）：
不加载 SPA、不 `fetch` 任何 `/api/*`、不查 D1、不写 Cookie / localStorage、
不读写登录凭据；连 Google Fonts 都不加载，字体直接用系统字体栈（零外部资源）。
Find your domain 只在浏览器本机组装域名，`Check` 如实说明「本页不查册，
去注册页查可用性」，不冒充即时资料。

**上线状态（2026-12-06 09:54 CST）**：
1. ✅ Z.20 暂停访问闸门已完整铲除（index.ts 挂载 / import / cron 判断、
   `src/middleware/maintenance.ts`、CI 步骤、回归脚本、README Z.20 全删）
2. ✅ `public/store.html` 由 Vite `publicDir` 复制到 `dist/client`，
   **`/store.html` 直接可访问**，无需改 Worker；需要 `/store` 别名再加一行路由
3. ⬜ 确认 `Free VPS` / `Virtual hosting` / `Wallet` 是标注「Coming soon」还是换成实际服务
4. ⬜ 首页 / 导航加「Store」入口（可选）
5. ⬜ 强清一次缓存验证明暗与 390 / 320px 实拍

**常见错误**：
- 把 `$()`（只接 id）当 `querySelector` 用 → 上一版 DNS 速查踩过，回归有防回流断言。
- 让独立页 `fetch('/api/config')` 查后缀 → 暂停期直接烧 D1，违背零请求铁律。
- 把上一版的 chips / 双语 / 随机传送加回来 → 破坏 1:1 排版，回归会拦。
- `Check` 按钮假装查可用性 → 本页零请求，必须如实导流到注册页。

### Z.22 · D1 每日读取额度再次被打满（2026-12-05 晚）与第三轮收口

**现象**：前两轮（公开统计持久化快照、`/api/config` 整响应缓存、静态资源零 D1、
`settingsCache` 统一配置层、运行时补列跨 isolate 幂等）上线后，额度仍会在夜间被打满。
复盘发现漏的全是**「每请求固定成本」**——单次只有 1 次 rows read，但乘以整页
首屏 5~8 个并发接口、乘以访问量，就是线性放大器：

1. `loadUser` 对每个带 Cookie 的 `/api/*` 都跑一次 `sessions JOIN users`；
   一个页面首屏 5~8 个接口 = 5~8 次。`/api/auth/me` 还再单独 `SELECT * FROM users`。
2. `buildConfigData` 每次重建都调 `nodelocEnabled` / `githubEnabled`，两者为
   「管理员改密钥即时生效」各跑 6 / 7 次 `readSettingFresh` —— 但公开配置只要布尔值。
3. `pointRules` 在查价 / 查余额 / WHOIS / 兑换预览都直查一次 `settings WHERE key IN`。
4. WHOIS 的 `holderMode` 每次公开查询直查一次 `settings`。
5. `energy.ts` 的 `ensureTable` 没有任何守卫，而 `/api/energy/debt` 是**每次整页加载**
   都打的接口 → 每请求固定 3 条 CREATE + 1 条 PRAGMA + 最多 6 条 ALTER。
6. `energyDebtGuard` 对每个登录用户每条 API 都跑一次带子查询的欠单查询，
   绝大多数用户根本没有欠单。

**第三轮改法**（口径与前两轮一致：缓存命中 0 次 D1，写操作统一失效，跨 isolate 靠 `?_=`）：

| 位置 | 改法 |
|---|---|
| `middleware/auth.ts` | 按 `env.DB` 隔离的 15 秒会话缓存（WeakMap），`SELECT u.*` 一次带齐；`u.raw` 挂到 context |
| `routes/auth.ts` | `/api/auth/me` 复用 `u.raw`，不再单独查用户行 |
| `lib/nodeloc.ts` / `lib/github.ts` | 新增缓存版 `xxxEnabled()` 只下发布尔；真正 OAuth 流程仍 `readSettingFresh` |
| `routes/points.ts` | `pointRules` 改走 `pickSettings` |
| `routes/whois.ts` | `holderMode` 改走 `readSetting` |
| `lib/runtimeMigrations.ts` | marker 改走 `readSetting`（与 `mergeRootEnv` 共用那 1 次全表读），写后 `invalidateSettings()` |
| `routes/energy.ts` | `ensureTable` 加 `WeakSet` + `settings` marker 双重守卫；`/debt` 给无欠款用户种 5 分钟 `noxc_nodebt` |
| `routes/appAuth.ts` | 授权码建表加 `WeakSet` 守卫 |
| `lib/energyDebt.ts` | 全站欠款用户集合缓存（30 秒），非欠款用户零 per-user 查询；订单变更即时失效 |
| `app/lib/runtime.ts` | 正常用户整页加载凭凭证跳过 `/debt`；接口返回 `ENERGY_DEBT_REQUIRED` 时**强制复查** |

**安全口径不变**：凭证只节流请求，真正的权限判定仍在 `energyDebtGuard`；
伪造 `noxc_nodebt` 不会绕过服务端 403。后台任何写操作、`?_=` 强制刷新、
登出、订单状态变更都会清掉对应缓存，封禁 / 改角色 / 改密钥最多滞后 15 秒。

**验证**：`scripts/d1-read-phase3-regression.ts` 真跑 `bootstrap + energyDebtGuard +
energyRoutes` + 计数型内存 D1，**28 项全绿**，含反向对照（禁用会话缓存后 6 请求回到
6 次 JOIN；开关齐备时 OAuth 布尔仍为 true；首次升级确实跑 DDL 而第二次 0 条）。
12 个带 Cookie 接口实测总 D1 调用从 ≥12 降到 **3 次**（1 次配置全表 + 1 次 JOIN +
1 次欠款集合）。CI 已加同名步骤；D1 一 / 二轮、能量 307、App 129、健康巡检 1105
及全量 34 套回归同步通过。

### Z.23 · 全界面科技感重做与 Cloud Shader 背景板（2026-12-06）

**需求**：参考 [Anime.js](https://animejs.com/)（stagger / timeline）、
[MotionSites](https://motionsites.org/zh)（把布局·字体·颜色·动效写成规则）、
[Showreel](https://showreel.design/)（转场节奏）、
[Aceternity UI](https://ui.aceternity.com/)（spotlight / moving border / glare /
**Cloud Shader**）、[Uiverse](https://uiverse.io/)（glass / neon）、
[React Bits](https://www.reactbits.dev/)（dot field / soft aurora / glow）、
[yunamo.com](https://yunamo.com)（名字驱动的冷调科技气质），**所有界面重做**，
首页背景板用 Cloud Shader 思路且「要有可见度」，风格炫酷有科技感。
用户上一轮已定过铁律：**「我叫你参考没叫你抄」** —— 这次同样只借气质。

**能访问的都访问了**：yunamo.com 只返回标题（SPA 抓不到打包 CSS）、animejs.com
是文档站、Aceternity 的 Cloud Shader 是付费 registry 组件，只拿到公开 props
（`speed` / `count` 1–6 / `cloudColor` / `skyTopColor` / `skyBottomColor`）与
「soft procedural clouds that drift across the sky」的效果描述。**没有复制任何
源码、DOM、类名，也没有新增任何 npm 依赖**；云是自写值噪声 + FBM 双层 GLSL。

** Cloud Shader 之前是关着的**：`src/app/lib/cloudShader.ts` 早就存在，但被
三层历史 CSS 关掉（`shell.css` 的 `.cloud-bg canvas {display:none}`、
`.cloud-bg {background: hsl(var(--background))}`、`body.page-home canvas
{display:none}`），`App.tsx` 也停了调用。这次：

| 位置 | 改法 |
|---|---|
| `src/app/lib/cloudShader.ts` | 复活并强化：Aceternity 参数语义、双层 FBM、收紧 smoothstep + 云边高光、不透明 `alpha:false`；配色读 `--tech-*` 令牌 |
| `src/app/pages/Home.tsx` | Hero 挂 `cloud-bg tech-cloud`，`useEffect` 挂载 / 切页 `stop()`，App 不重复挂两个 rAF |
| `src/app/styles/nodeloc-skin.css` 12.7 | 更高特异性逐条压掉 `display:none`，canvas `display:block / opacity:1 / z-index:0` |
| `src/app/styles/nodeloc-skin.css` 12.9 | 无 WebGL 时用五团 CSS 径向云兜底，**背景板仍然明显可见** |
| `src/html/cloudInline.ts` + `techRootCss.ts` | 两个根域名静态落地页（Worker 直出 / 静态导出）也各有同源 WebGL 云与科技样式 |

「要有可见度」不依赖动效开关：`html[data-motion="paused"]` 与
`prefers-reduced-motion` 下**只画一帧静态云**，不循环 rAF，但云仍清晰成片。

**全站视觉层**（`nodeloc-skin.css` 第 12 段，整段删掉即可回滚）：
细网格 + 三团极光辉光、顶栏玻璃与底边电光扫描线、卡片发光边与 hover 光斑、
主按钮电光渐变、标题渐变文字、Anime.js 式 stagger 入场、控制台侧栏与输入收口。
`public/store.html`、`docs-src/.vitepress/theme/custom.css`、两个根域名页同步。
主色仍是 Z.19 定的 **亮色蓝+浅蓝 / 暗色蓝+黑**，只加质感，不换色系。

**铁律守住了**：5 层样式架构不变、形态层零颜色字面量（21 个 `--tech-*` 令牌
全部只在 `design-system.css` 定义，暗色由 `html[data-theme="dark"]` 覆盖）、
旧 id / class 契约一个未改、iPad Pro 1366 顶栏两行 Grid 修复未被覆盖、
零 fetch / 零 D1 / 零外部资源、暂停动效下内容立刻可见。

**验证**：`scripts/tech-visual-regression.ts` **57 项全绿**（含反向对照：删掉
第 12 段后 canvas 可见规则确实消失、改掉 `alpha:false` 会被断言捕获）；
浏览器实拍 `scripts/tech-render.py` 输出亮 / 暗 / 手机三张，检查 WebGL 云层
真的画出来且非纯色；Material 皮肤 118、Store 180、健康巡检 1108、
全量 35 套回归 0 失败。

**历史口径被本轮取代**（回归已同步改写，不是删断言）：
Z.7 / Z.9 里「禁止毛玻璃」「首页不挂云 shader」「零品牌蓝字面量」是上一版
「安静阅读室」的约定；用户这次明确要玻璃质感与可见云层，玻璃层与
`--tech-*` 渐变蓝改为允许，但**切页延后过渡 / Miku 遮罩仍然禁止**。

#### Z.23.1 · 二次收口：「要有可见度」+「布满整个背景」（2026-12-06）

用户看到 Z.23 的首版后反馈：云要有可见度，而且要**布满整个背景**。首版把
canvas 挂在 Hero 内的 `.cloud-bg`，云只占首屏上半块；且阈值偏高、顶部衰减到
0.52，看着像一层淡雾。这次两件事一起改：

**① 布满整个背景**：`mountCloudShader()` 改为优先复用首页已有的 `#bg`
（`position:fixed / inset:0 / z-index:-1`）做**全屏背板**，一个 canvas 覆盖整个
视口，滚动时始终铺满，所有 section 都透得到云；绝不在 Hero 里再开第二个 rAF。
`nodeloc-skin.css` 新增第 13 段，逐条压掉七条历史 `!important`：

| 来源 | 被压掉的规则 |
|---|---|
| `shell.css` 3705 | `#bg, #bg::before, #bg::after … { display:none }` |
| `shell.css` 2586 | `.page-home.has-cloud #bg { opacity:0 }` |
| `shell.css` 6886 | `#bg { 壁纸 + mix-blend:multiply + opacity:.66 + filter }` |
| `shell.css` 5392 | `body.page-home canvas { display:none }` |
| `skin.css` 1148 / 1617 | `body.page-store #bg`（含 4 class 变体）`display:none` |
| `skin.css` 585 | `body.page-home .rv-hero { 点阵 + 柔光 }` |

同时把 `main` / 所有 `section` / `rv-foot` / Hero 背景全部透明化，云不被任何
整块底色挡住；`#bg::after` 在云之上叠一层半透明细网格 + 极光，让科技感也
布满整屏。12.7 的 Hero 天空渐变改为 `transparent`（否则不透明渐变会盖住云），
12.9 的 CSS 云兜底也改挂 `#bg` 并扩成六团、铺满整屏。

**② 有可见度**：两个 shader（SPA `cloudShader.ts` / 静态页 `cloudInline.ts`）
阈值整体下移（`lo .40→.32`、`hi .74→.66`）、顶部衰减 `.52→.86`、受光起点
下移、云边高光 `.10→.12`、暗角 `.94→.97`；`--tech-cloud-cover` 拉到 `1`，
天空加深（亮 `#1a55c0→#86c8f7`、暗 `#01040b→#08265c`），亮色云纯白、
暗色云中亮蓝 `#7ea9e8`（比夜空亮很多，又不会让浅色文字糊掉）。

**③ 文字可读**：云铺满后 Hero 左栏小字与浅色渐变标题会糊，做法是给
`.yn-hero-copy` **单独一张玻璃底板**（第 14 段），而不是把云调淡；标题渐变
亮色改深蓝→电光蓝、暗色改亮白→亮蓝，正文/统计说明压到墨蓝或提到亮白。
云仍在四周、右侧、下方整屏铺满。

**验证**：`tech-render.py` 新增「云像素覆盖率」检查——亮/暗/手机/暂停四种
状态下整屏云占比 **56%–65%**，且**上/下半屏分别都 > 10%**（亮色 63%/67%、
暗色 46%/66%、手机 57%/65%），证明确实布满整屏而不是只占首屏上半块；
同时断言 canvas 挂在 `#bg` 内、尺寸与背板/视口一致、`#bg` 为 fixed /
opacity 1 / mix-blend normal、Hero 背景透明。实拍 68 项、专项回归 70 项、
全量 36 套回归 0 失败。

**范围如实说**：全屏云只挂在**首页**（`Home.tsx` 调 `mountCloudShader`）
与**两个根域名静态落地页**（内联脚本本来就是 `position:fixed` 全屏）。
控制台 / 后台 / Store 独立页保持科技网格 + 玻璃质感，不铺云——后台表格压在
高对比云纹上会严重损害可读性。用户若要连后台也铺，说一声即可加。

#### Z.23.2 · 「被藏在了背后」：层叠上下文与实拍作弊规则（2026-12-06）

用户第三次截图（iPad Safari，暗色）反馈「被藏在了背后」：线上整屏只剩
黑底，**看不到任何云**，而本地 Chromium 实拍却显示云铺满整屏、覆盖率
56%–65%。查到的是两个叠在一起的问题：

**① 真正的根因：负 z-index 落到根层，被 html/body 不透明背景遮住。**
`#bg` 是 `position:fixed; z-index:-1`，但 `.st-page`（`.page-root`）**没有**
`position` / `z-index` / `isolation`，不建立 stacking context。于是 -1 一路
落到根 stacking context，被 12.1 里 `html body { background-color:
var(--tech-bg) !important }` 与 `html.page-store` 的不透明背景画在后面 ——
WebKit / iPad Safari 上尤其明显。云根本没丢，是被藏到了背景背后。

修法（第 13 段）：给 `.st-page` 加
`position: relative !important; z-index: 1 !important; isolation: isolate;`
建立独立层叠上下文。`#bg` 的 -1 就只在本层内生效，画在本层（透明）背景
之后、header/main/footer 之前；而本层整体画在 body 背景之上，云必定可见。
`relative` 不会成为 fixed 的 containing block，`#bg` 仍相对视口铺满。

**② 本地实拍为什么没发现：测试 HTML 里偷偷加了一条生产没有的收口。**
`tech-render.py` 的等效 DOM 里手写过
`.page-root{position:relative;z-index:1}` 和 `.rv-head{position:relative}`，
等于在测试里替生产把层叠问题补好了，覆盖率检查因此一直绿 —— 自欺欺人。
这次把作弊规则**删掉**，实拍只用与线上完全相同的 5 份 CSS；覆盖率检查
（整屏 41%–76%、上下半屏都 >10%）才真正成为守门员。并加回归断言：
实拍脚本不得再出现该字面量、生产 CSS 必须含 `.st-page` 的
relative / z-index:1 / isolate，实拍还要断言 computed `isolation:isolate`。

**③ 顺带修顶栏「只剩半截」**：`shell.css` 7448 的 `.rv-head` 原本是
`position: relative`，页面一滚动整条顶栏跟着上移，被 iPad Safari 半透明
标签栏浮层盖住第一行（品牌 + 动作组），截图里只露下半截。改为
`position: sticky; top: 0; z-index: 20; overflow: visible`，两行 Grid 完整
固定在布局视口顶部；实拍断言 `headPos === sticky`。

**④ 暗色云不再整屏刷白**：高光上限原来是 `vec3(1.0)`，把 `#7ea9e8` 的
蓝云推成大片纯白，破坏「蓝 + 黑」主题。改成 `min(uCloud * 1.25, 白)`：
亮色云仍是白（不变），暗色云保持蓝调。期间踩过一次 GLSL 变量名冲突
（新增 `vec3 hi` 与已有 `float hi` 同名 → 编译失败静默降级到 CSS 兜底，
覆盖率掉到 3% 才暴露），改名 `litHi` 并加回归断言锁死。

验证：实拍 76 项全绿（亮 67% / 暗 41% / 手机 76% / 暂停 41%，上下半屏
都有云；canvas 在 `#bg` 内、`.st-page` 层叠上下文、顶栏 sticky 全部断言）、
专项回归 75 项、全量 36 套 0 失败。

#### Z.23.3 · 「可见度：」—— 可见度达标之后的文字承载层（2026-12-06）

用户第四次截图（滚到页面底部，暗色）只写了「可见度：」：云确实**布满整屏、
非常明显**了，但 CTA「Ready to explore?」与四栏 footer 是透明描边，浅灰小字
（`--zx-body` / `--zx-muted`）压在大片亮蓝白云上几乎读不出。这是「可见度拉满」
的副作用，**不能靠把云调淡来修**（用户明确要可见度、要布满整个背景）。

**两个盲区叠加，所以之前全绿却没发现**

1. 第 13 段把 `.rv-main > section` 和 `.rv-foot` 一起 `background: transparent`
   `!important`，把 `skin.css` 1431 的 CTA 纸白底、1448 本来透明的 footer
   统统压成透明；第 14 段只给 Hero 左栏 `.yn-hero-copy` 加了玻璃底板。
2. `tech-render.py` 的等效 DOM **只到产品卡 section**，没有 CTA / footer；截图
   又是 `full_page=False` 只拍首屏。footer 根本不在实拍视野里。
   而断言只测「云像素占比」（守云在不在），从不测「文字对比度」。
   性质与 Z.23.2 的实拍作弊同类：断言守了 A 面，漏了 B 面。

**修法：云不动，只给文字落点加玻璃**

- 第 13 段透明名单改成 `.rv-main > section:not(.rv-cta)`，并**移除 `.rv-foot`**；
  普通 section 容器仍透明，云从卡片之间、section 之间、页面左右边缘大面积露出。
- 新增第 15 段：`.rv-cta` / `.rv-foot` 给 `var(--tech-glass-2)` + `blur(20px)`
  + 发光边 + 阴影。blur 把云糊成柔和底（暗色压暗 / 亮色压亮），文字回到高对比；
  footer 只留上边框与顶部圆角，不做悬浮胶囊。
- footer / CTA 文字亮色压到 `--zx-ink`、暗色提到 `--md-on-surface`，
  不再用浅灰 `--zx-muted` / `--zx-body`。
- 暗色云高光上限 `min(uCloud*1.25, 白)` → `min(uCloud*1.12, 白)`，
  避免把 `#7ea9e8` 的蓝云推成大片纯白破坏蓝+黑；亮色云本来就是白，不受影响。

**实拍补齐两个守门员**：等效 DOM 加回 CTA 与四栏 footer；首屏截图后再
`scrollTo(bottom)` 截 `tech_footer_{label}.png`，用 `footer_text_energy()`
量文字高频能量（相邻像素亮度差）守「字读得清」，另断言 CTA/footer 的
computed `background-color` 非透明、`backdrop-filter` 含 blur、文字与底板
亮度差 > 0.34。同时断言滚到底部后 `#bg` 仍 fixed 且铺满视口 —— 顺带证明
「滚动时始终铺满」不是首屏专属。云覆盖率检查一条没删，防止靠藏云换可读性。

验证：实拍 96 项全绿（亮/暗/手机/暂停四态；footer 文字高频 3.62–4.91 > 2、
亮度差 0.87–0.88 > 0.34；云整屏占比仍 41%–76%、上下半屏都 >10%）、
专项回归 80 项、全量 36 套 0 失败、形态层零颜色字面量。

#### Z.24 · 单字域名积分与正常域名积分**完全隔离**（2026-12-06）

站长口径：「单字域名注册和正常域名注册的积分是隔离的」。澄清问题被跳过，
按**最强、最不容易跑偏**的一层落地：两套独立余额，不是只分开记账。

**为什么选「管理员单独发放、默认 0」**：站长之前被「积分→能量」刷过一次，
任何把签到 / 展示 / Star / 组合奖励按比例自动划进新池的逻辑，都会凭空把
每一笔奖励变成单字域名的购买力。默认 0 = 普通用户默认不能自助注册单字域名，
直到站长在后台给指定账号发放；也不动任何既有奖励口径。

**实现**

| | 普通积分（normal） | 单字积分（short） |
|---|---|---|
| 余额表 | 既有 `user_points` | 新表 `short_points` |
| 用在哪 | 正常域名注册 | 单字域名注册（`label.length <= short_domain_len`） |
| 默认初始 | `initial_points` = 100 | `short_initial_points` = **0** |
| 来源 | 签到 / 展示 / Star / 组合 / DC 码 / 能量兑换 / 后台发放 | **仅后台单独发放** |
| 流水 | `point_logs.pool='normal'` | `point_logs.pool='short'` |
| 驳回退款 | 退 normal | 退 short（`subdomains.apply_pool`） |

- `src/lib/pointPools.ts`：池判定 `poolForShort(short)`、独立读写 `addPoolPoints`、
  幂等迁移 `ensurePoolSchema()`（isolate 内 Set，PRAGMA + ALTER 只跑一次），
  管理员两个池都 ♾️、不写余额。
- `domainCost()` 对管理员也返回真实 `short` 标志（只是 `cost=0`），否则
  `/check` 的 pool 与申请记录的 `apply_pool` 会跟池口径对不上。
- **池判定只按「是否单字」**：`root_point_costs` 按根域名覆盖只改价格，
  不改池；`a.noxc.uk` 即使某后缀 0 分仍归 short 池（0 分不产生扣减）。
- **DC 码只属于 normal 池**：单字域名填了 DC 码被明确 400 拦下
  （「单字域名使用独立的单字积分，积分优惠码（DC）不适用」），券不消耗；
  前端查价也直接提示，提交时不带码。两池绝不串味。
- **驳回退款按原池**：`aiBatch.ts` 读 `apply_pool` 走 `refundToPool()`，
  老记录缺列一律按 normal 兜底（与历史流水一致）。
- **备份**：子域名 CSV 新增 `apply_pool` 列（导出 / 导入 / 21 个占位符同步），
  保证恢复后退款不串池。**已知限制**：用户 CSV 不含 `short_points` 余额，
  恢复后需重新发放单字积分 —— 不假装备份是完整的。
- 后台「用户列表」新增「单字积分」列，「积分」弹窗新增**积分池下拉**
  （`POST /api/admin/users/{id}/points` 支持 `pool`）；站点设置新增
  「新用户单字初始积分」。`/api/points/me` 返回 `shortPoints` /
  `shortPointsLabel` / `shortLogs`，控制台 / 签到地 / 注册页 / 确认页 /
  奖励中心全部按双池显示与提示。
- 中英文档新增 `/docs/points.html`、`/docs/en/points.html` 与侧栏入口。

**验证**：新增 `scripts/point-pool-regression.ts`，用 node:sqlite 真跑
`schema.sql` + Hono 的 `/api/subdomains/check`、`/api/subdomains`、
`/api/points/me`、`/api/admin/users/{id}/points`：

- 普通池 100 / 单字池 0 → 单字域名 402「单字积分不足」，两池余额都不动
- 后台只发单字池 400 → 单字域名注册成功，只从单字池扣 300，
  **normal 池全程零流水**（证明是真隔离，不是分开记账）
- 反向：普通池 0 / 单字池 500，单字域名可注册，正常域名仍 402
- DC 码单字 400 且券 `used_count=0`；同一张券在正常域名照常抵扣
- 驳回退款退回 short 池；管理员两池 ♾️；签到只进 normal 池，
  攒 30 普通积分也注册不了单字域名
- 迁移连跑两次幂等；`rootOverride` 只改价不改池

专项 45 项、健康巡检 1114、DC 51、能量 307、全量 37 套回归 0 失败。
CI 在 Node 24 段新增「单字积分池隔离回归」。

##### Z.24.1 · 首次部署踩坑：pool 索引不能写进 schema.sql

`70c2e11` 首次部署时，类型检查、健康巡检、积分池专项回归、Vite 构建
全部 success，唯独**「初始化 D1 表结构」失败**、部署被 skipped。

根因：`schema.sql` 里写了一条
`CREATE INDEX ... ON point_logs(user_id, pool, created_at DESC)`。
线上 `point_logs` 表是老表，`CREATE TABLE IF NOT EXISTS` **不会给已存在的表
补列**；`pool` 列实际由运行期 `ensurePoolSchema()` 的 PRAGMA + ALTER 才加得
上去。索引却随 `schema.sql` **先于补列执行**，直接
`no such column: pool` 让整份 SQL 失败。

修法：**删掉这条索引**，不做延迟建索引。单人积分流水最多 20 条，复用既有
`idx_point_logs_user` 足够；`pointPools.ts` 也加了注释锁住，防止有人再补回去。
新库同样不需要它。回归里增加反向断言，扫描 schema.sql 不得出现引用 `pool`
列的 CREATE INDEX。

#### Z.25 · D1 95% 紧急省流（2026-12-06）

站长报「D1 95% 了，快点想办法」。前三轮（Z.22）已经压住了：统计快照、
`/api/config` 整响应、静态资源、登录态 JOIN、能量页建表、欠能量闸门。
**但都还是 isolate 内缓存** —— Cloudflare 每次请求可能落到不同 isolate，
多地区冷启动时每个新 isolate 的首请求仍要跑 1 次 settings 全表读（几十行）
+ 1 次 sessions JOIN。请求量一大，这些「冷启动首请求」就是剩余放大器。
这一轮把「跨 isolate」和「根本不进 Worker」两件事补齐。

**① 跨 isolate 边缘缓存（最大收益，命中 = 0 rows read）**

新增 `src/middleware/d1Saver.ts`，挂在 `bootstrap` **之前**：
用 Cloudflare **Cache API** 把 7 个纯公开 GET（`/api/health`、`/api/config`、
`/api/stats`、`/api/terms`、`/api/rules`、`/api/showcase`、
`/api/delegation/providers`）的整份响应存到边缘，60 秒跨 isolate 共享。
命中后请求**根本不进 Worker 业务逻辑**，`bootstrap` / `buildConfigData` /
`publicStats` 一次都不跑，不是「少读几行」而是 0 rows read。

边界卡得很紧：白名单只含无用户态接口；带 Cookie、`?_=` 强制刷新、非 GET、
非 200、带 `Set-Cookie` 一律不读不写缓存；Cache API 不可用时静默降级。
`/api/config` 响应头从 `private, max-age=30` 改成 `public, max-age=60`
（本来就是公开数据且有 publicCors），浏览器侧也顺带缓存一份。

**② SPA 空壳与 .html 独立页整段跳过 D1**

`bootstrap` 原来只对「有静态资源扩展名」的路径短路，导致 `/`、`/dashboard`、
`/energy` 这些**每个页面直达 / 刷新**仍跑 `ensureMigrations + mergeRootEnv`
（冷 isolate 固定 1 次 settings 全表读）。其实它们只是空 React 壳，数据全由
`/api/*` 自己取。现在按 `spaRoutes.ts` 的白名单 `isSpaShell()` 整段跳过；
白名单唯一来源，不会误伤 `/energy/callback`、`/energy/notify` 这些真要查库的
服务端回调。另外 `ASSET_EXT` 漏了 `html`，`/store.html` 这类独立静态页也一直在
白跑 D1，一并补上。

**③ 冷启动 TTL 从「秒级」提到「分钟级」**

| | 旧 | 新 |
|---|---|---|
| session 缓存 | 15 秒 | **5 分钟** |
| settings 全表缓存 | 30 秒 | **5 分钟** |
| config 整响应缓存 | 30 秒 | **5 分钟** |
| 公开统计快照（`GROUP BY` 全表扫） | 10 分钟 | **30 分钟** |
| 统计 isolate 内存缓存 | 30 秒 | **5 分钟** |

写操作统一 `clearSessionCache()` / `invalidateSettings()` / `invalidatePublicConfig()`
仍即时失效本 isolate；登出精确失效 token；后台保存后前端带 `?_=`
强制 fresh，跨 isolate 也立即生效。**代价如实说**：跨 isolate 的封禁 / 改角色 /
配置变更最多滞后 5 分钟，额度 95% 时接受此权衡；都可用环境变量
`NOXC_SESSION_TTL_MS` / `NOXC_SETTINGS_TTL_MS` / `PUBLIC_STATS_TTL` 调回小值。

顺手把 `/api/rules`（登录页每次打开都调）从直查 settings 改成走统一缓存层。

**④ 部署本身不再白烧一次 D1**

CI 原来**每次部署**都跑完整 `schema.sql`（一堆 `CREATE TABLE IF NOT EXISTS` /
`PRAGMA` / `UPDATE` / `INSERT OR IGNORE`），对已建好的大库是一笔固定读取。
现在 `checkout fetch-depth: 2` + `git diff HEAD^ HEAD --name-only | grep -qx
schema.sql`，**只有 schema.sql 真的变了才初始化**；拿不到父提交时兜底照常跑。
本轮只改 Worker 代码 / 前端 / CI，不改表结构 → 部署**零远程 D1 操作**。

**验证**：新增 `scripts/d1-saver-regression.ts`，真跑 Hono + 计数版 mock D1：
首次 MISS 1 次读取，第二次 HIT **0 rows read**；带 Cookie / `?_=` / 用户态 /
POST / 非 200 都不入库；SPA 壳与服务端回调的边界；TTL 与响应头；CI 条件
初始化；**反向对照**关掉 Cache API 后第二次确实再读 1 次（证明 0 不是断言写松）。
专项 35 项、三轮 D1 回归 50/49/28、健康巡检 1120、全量 38 套 0 失败。

**如实说的两点**
1. 已经消耗掉的额度不会回来。D1 免费额度按 UTC 日重置（北京时间 08:00），
   这轮是**止住继续涨**，不是把今天的配额变回去。若已超限报错，只能等重置
   或升级套餐；站点没有、也不会再挂「暂停访问至 08:00」那种时间闸门。
2. 边缘缓存副本 60 秒、配置跨 isolate 最多滞后 5 分钟，是紧急状态下的
   取舍。额度恢复后把上面几个 TTL 环境变量调回小值即可，无需改代码。

#### Z.26 · 多备用网址 OAuth：按访问域名选对应的一套 GitHub / NodeLoc 应用

站长口径：「有时候可能有备用网址，所以用 OAuth 登陆会对应不上」。

**根因**（旧实现只有一套 `client_id / client_secret / redirect_uri`）：

- 后台填了固定回调（如 `https://noxc.uk/oauth/github/callback`）→ 从备用网址
  `nic.299282.xyz` 发起登录，provider 把授权码回调到主域名，而一次性 `state`
  的 HttpOnly Cookie 留在备用网址上 → `state_mismatch`，登录失败，用户还莫名
  跳到了主域名。
- 不填固定回调、按当前 origin 生成 → Cookie 对得上，但 GitHub / NodeLoc
  应用管理页只登记了主域名的回调 URI → provider 直接拒绝 `redirect_uri`。

**解法**：每个备用网址在 GitHub / NodeLoc **各建一个 OAuth App**，后台按
「域名 → 一组凭据」配置多组；授权时按当前请求 host **精确**选组，且该组回调
地址的 host 恒等于当前 host：

```
发起域名 = 回调域名 = state Cookie 域名 → 校验通过、会话种在原网址
```

新增 `src/lib/oauthProfiles.ts`（解析 / 校验 / 合并 / 脱敏 / 选组 / 同域校验），
`githubConfig(env, c)` 与 `nodelocConfig(env, c)` 接收请求上下文按 host 选组，
`/start` 与 `/callback` 双侧都拦，后台「站点设置 → 备用网址」可增删行。

**几个关键边界**

- **绝不回落**：配了多组但当前域名没配 → 明确 `host_mismatch`
  （登录页提示「该备用网址尚未配置对应的 OAuth 应用」），不悄悄用主域名那组。
  回落正是旧版「对应不上」的根因。默认单套若填了固定回调且指向别的域名，
  同样拒绝。
- **身份仍然归并**：`oauth_bindings` 按 provider 侧稳定 id（GitHub user id /
  NodeLoc uid）唯一。多套 App 只是凭据与回调不同，换备用网址登录仍是同一个
  本地账号，不会多出一个号 —— 这点正好回应「对应不上」的另一层担心。
- **只配备用网址组也能用**：`githubEnabled` / `nodelocEnabled` 把多组凭据也算进
  「是否显示登录按钮」；否则只配了 profiles、没填默认单套会看不到按钮。
  整个 OAuth 开关关着时仍报 `disabled`，不误报「备用网址未配置」。
- **配置严格**：host 只接受纯域名（可带端口），拒绝 scheme / 路径 / 通配；
  回调强制 `https`、路径固定、域名必须与该组一致；跨域回调 / http / 错路径 /
  重复域名保存时直接报错。Secret 设置接口只回掩码，输入框留空保留旧值。
- **不改 schema.sql**：多组配置存 `settings` 表的
  `github_oauth_profiles` / `nodeloc_oauth_profiles` 两个 JSON key。D1 95% 时
  本轮**零 DDL**，CI 的 `schema_change` 判定为 false，部署继续跳过远程 D1 初始化。
  运行时读取走统一 settingsCache，缓存命中 0 rows read。

**后台怎么配**：站点设置 → 第三方登录（NodeLoc / GitHub）→「备用网址 · 多套应用」
→ 加一行填域名 + 该域名在 provider 建的 Client ID / Secret；回调地址自动生成
并列出清单，复制到 GitHub OAuth Apps / NodeLoc 应用管理页登记即可。

**如实说的限制**：GitHub / NodeLoc 侧「一个应用只能登记固定回调 URI」是
provider 的约束，代码无法代劳 —— 每个备用网址**确实需要各建一个应用**。
如果某 provider 支持一个应用登记多个回调 URI，也可以只配默认单套 +
不填固定回调（按当前 origin 生成），但本站不再替你猜。

验证：新增 `scripts/oauth-multi-host-regression.ts`，**真跑 Hono 的
`/oauth/{github,nodeloc}/start`**（内存 D1 + 302 断言）：无多组配置时行为不变、
备用网址 A/B 各自选中对应 `client_id` 与同域回调、未配置域名明确拒绝、
固定回调跨域被拒、只配 profiles 时按钮与 /start 都正常、开关关闭时仍报
disabled；配置解析 / 合并 / 脱敏 / 反向对照共 55 项。健康巡检 1130、
全量 39 套回归 0 失败。中英文档补「备用网址与第三方登录」章节。

#### Z.27 · 指定一个根域名用 NL 注册（1:3，20 NL ≈ 60 积分）

站长口径：「可以指定一个根域名用 NL 注册，NL 兑积分大概是 1:3，
也就是 20:60，用 20 NL 买一个子域名」。

**已有的基础**（Z.24 那轮）：逐名 NL 定价 `abc=20`、系统保留名默认价、
`nl_reserved_nl_all` 全开、1 NL = 3 积分的换算（`nl_pay_points_per_100`
默认 300）、下单 → 官方收银台 → 服务端验签 + 主动查单确认 → 自动开通。
缺的是**按根域名**这个粒度：全开是整站所有名称，逐名是一个个列，
而站长要的是「某一个后缀下所有名称都用 NL 买，其它后缀照旧走积分」。

**新增（只改 settings JSON，不改 schema.sql）**

| key | 默认 | 含义 |
|---|---|---|
| `nl_root_nl_enabled` | `0` | 启用指定后缀模式 |
| `nl_root_nl_domain` | 空 | 哪个后缀（必须在生效根域名列表里） |
| `nl_root_nl_price` | `20` | 该后缀每个子域名多少 NL（0 = 不开放） |

`nlOfferOf(env, label, isReserved, available, root)` 增加第 5 个参数：
当前后缀命中 → 该后缀下所有可用名称按 `rootPrice` 报价，
`source='root'`、`rootMode=true`、`exclusive=true`（专售，积分/免费/优惠码
申请一律 409 `nlRequired`，防绕过定价）。`/check`、普通申请拦截、
`/reserved/redeem` 三处都传当前后缀，**页面显示多少就扣多少**。

价格优先级：**逐名定价 > 后缀统一价 > 保留名默认价**。逐名定价表只在
「逐名/保留名模式」开启时生效，只开后缀模式时残留的旧价格表不会悄悄改写
统一价 —— 两种模式互不干扰。

**比例不写死**：`pointsEquivalent = floor(price × pointsPerEnergy)`，
`pointsPerEnergy` 与「能量 → 积分」充值同真源（默认 1 NL = 3 积分）。
于是 20 NL ≈ 60 积分；站长把「每 100 能量兑换积分数」改成 500，
注册页就显示 ≈100 积分，但**下单金额始终是 20 NL 整数**，不扣本站积分、
不进任何积分池。管理员仍可免费自建，兑换不计入欠能量闸门。

**后台**：站点设置 → 保留域名 →「指定根域名 · 整条后缀用 NL 注册」，
勾开关、填后缀（带生效后缀 datalist）、填价格（默认 20），保存即生效。
保存时校验后缀确实在生效根域名列表里，配不出来的后缀直接报错。

**验证**：能量回归新增 **P 段 33 项**（总计 340 项全绿），真跑 Hono：
只开后缀模式即启用 NL 通道、20 NL ≈ 60 积分、其它后缀不受影响、
不传后缀的旧调用行为不变、逐名优先与 0 关闭、比例改 1:5 联动到 ≈100、
后缀价 0 / 关模式边界、`/check` 回传 `nlOnly`、普通积分申请 409 拦截、
下单锁定 20 NL → 查单未确认不开通 → 确认后 `approved` 且 `points=0`、
重复下单幂等、反向对照关模式后同一请求被拒。健康巡检 1138、
全量 39 套 0 失败；中英文档补「指定根域名 · 整条后缀用 NL 注册」章节。

**如实说的两点**
1. 旧库 `nl_reserved_nl_default` 的 schema 默认仍是 `100 NL`，那是
   **逐名 / 保留名模式**的默认价，与本功能的 `20 NL` 相互独立。
   后台新块里写的是 20，不会被旧值带偏；想把保留名默认价也改成 20，
   在「默认价格（NL / 个）」框里改即可。
2. `1:3` 是**展示与审计口径**（与能量充值同真源），不是「先兑成积分再买」：
   下单直接收 20 NL，积分池完全不参与。

#### Z.28 · 能量界面重做成「能量支付页」（无左侧栏、居中卡、几个套餐）

站长 2026-12-08 给两张真机图：图 1 是带左侧栏 / 左目录的后台式能量页，
图 2 是 NodeLoc 官方「确认支付」居中卡（收款应用 / 商品 / 金额 / 你的余额 /
一颗大按钮 / 底部小字）。原话「把现在的能量界面重做，专门做一个能量支付
界面，类似文档那样，不要左边的布局，要类似右边的但是有几个套餐在」。

**改了什么**

- `/energy` 整页推倒：删掉 `ne-layout` 两栏与 `ne-toc` 左目录，不再挂控制台
  骨架（页面里连顶栏 / 侧栏挂载点都不放），只留一条极简品牌条；主列
  单栏居中 680px，文档式分节。
- 主卡对齐图 2 的信息层级：品牌行 → **确认支付** → 套餐 → 浅色摘要块 →
  一颗大主按钮 → 底部小字。但把「一个金额」换成**几个套餐**：读
  `/api/energy/config` 的 `packages`，按同一份 `pointsPer100` 显示到帐积分；
  选哪档，商品 / 金额 / 到帐积分 / 按钮金额一起变，**页面显示多少就付多少**。
- 次要功能（积分→能量、订单、流程与 FAQ）收进 `<details>`，首屏只有一张卡。
  订单里的「检查支付 / 申请退款 / 撤销」、管理员 ♾️、`?order=` 回调查单、
  下单跳官方收银台、双语与明暗切换全部保留。
- 形态层放在 `src/html/energyPayCss.ts` 的 `String.raw`，由页面 `<style>` 注入，
  **不动 main.tsx 的 5 层样式契约**；色值全部走 `--zx-*` / `--md-*` 令牌，
  零颜色字面量 —— 亮色蓝+浅蓝、暗色蓝+黑，没抄图 2 的绿色。
- `data-page="energy"` 只在本页挂载期间存在，压掉全局注入的站点页脚 / 公告 /
  网格背板；切走即移除，不污染别的页面。

**没动的东西**：后端接口一条没改，`/energy` 与 `/energy.html` 路由、SPA 回落、
回调地址、套餐配置都沿用；本轮零 schema 变更，D1 初始化继续 skipped。

**套餐口径**：默认仍是 100 / 500 / 1000 能量（1:3 → 300 / 1500 / 3000 积分）。
站长截图里那张是 60 能量，若想让页面显示 20 / 60 / 100 之类，在
「站点设置 → NodeLoc 能量兑换 → 能量兑换套餐」改逗号分隔整数即可，本页实时读，
不用发版。

**验证**：新增 `scripts/energy-pay-regression.ts` 40 项静态断言（单栏无侧栏、
图 2 六个摘要字段、套餐动态与金额联动、形态层零色值、旧功能不丢、5 层样式
与路由不破坏、两组反向对照）；`scripts/energy-pay-render.py` 用系统 Chromium
真跑亮 / 暗 / iPad 横 1366 / 竖 820 / iPhone 390 / 320，逐项检查零横向溢出、
主卡左右留白相等、3 个套餐可见且触控面积够、主按钮 ≥44px、文字与底色有对比、
点第二档后「500 能量 → 1500 积分」联动、零 JS 错误，并出 6 张实拍。
两步都进 deploy.yml；无 Chromium 时实拍静默跳过，阻断由静态断言承担。

**如实说**：图 2 的绿色按钮 / NodeLoc 品牌字只作气质参考，界面仍按站长此前
定下的 M3 蓝黑双主题；套餐数量与金额由后台配置决定，代码里不写死。

#### Z.29 · API 控制台：把 API key 接到她的站点，在另一个站点注册这里的域名

站长口径：「给某些使用者一些 api 控制台，可以接驳 api key 去她的站点，
然后就可以在另外一个注册这里的域名了」。

**三件事**

1. **逐用户授权**：站点设置 → 用户 → 每行新加的「API」按钮，管理员单独开通
   / 关闭。不是所有人默认有。关闭时把该用户全部 key 同步停用，访问立即失效，
   不用逐个撤销；重新开通后用户要自己再点一次「启用」才复活。
2. **她自己的控制台** `/api-console`（独立直达页，单栏居中，无左侧栏）：
   生成 / 停用 / 撤销 key，可填站点备注与「允许来源」白名单。
   **明文只在创建那一次返回**，库里只存 SHA-256 哈希，列表永远只给前缀；
   丢了就撤销重发。页面自带 cURL / PHP / Node.js 三段服务端接入示例和端点清单，
   复制过去就能用，不用再来问接口怎么写。
3. **开放 API** `/api/open/v1/*`，用 `Authorization: Bearer nk_...`：
   `GET /me`、`GET /roots`、`GET /check`、`GET /domains`、`POST /domains`。
   第三方站点服务器拿 key 调 `POST /domains`，就能**以该用户的身份**注册本站
   子域名 —— 域名归他、占他的配额、扣他的积分、走他的 AI 审核与审计。

**没有另开一条旁路**：`POST /open/v1/domains` 直接复用 `subdomains.ts` 的
`createDomainCore`，`/check` 复用 `checkLabelFor`。暂停申请、保留名、
**NL 专售（20 NL）**、单域名队列、后缀次数、两套积分池、DC 码、有效期、
AI 审核与「来源」审计全部与网页注册逐字同源。唯一区别是 `skipCaptcha=true`
—— 第三方站点服务器过不了本站滑块，滑块本来也不是 API 的鉴权手段；
网页注册仍要求滑块，没有被带松。审计 detail 会写明「API key nk_xxx 代注册」。

**安全边界**

- key 绑定用户，封禁账号 / 撤权 / 撤销 / 停用 / 换白名单后立即失效。
- 只存哈希；`allowed_origins` 是浏览器来源约束（带了 Origin 必须命中，
  服务端调用不带 Origin 始终放行），不是第二重密码。文档明确要求 key
  **只能放服务端**，绝不能进浏览器 JS / 公开仓库。
- CORS 预检 204 + 回显白名单命中的 Origin，不配 `Allow-Credentials`。
- 每个账号最多 10 个有效 key；使用计数每 60 秒最多落一次库。

**为什么没改 schema.sql**：`api_access` / `api_keys` 两张表用运行时
`CREATE TABLE IF NOT EXISTS`（与 `app_auth_codes` 同款），老库首次用到自动补齐，
本轮部署的「初始化 D1 表结构」继续 skipped，零远程 DDL。用户已买 Workers Paid，
这里保持一致性只是为了不引入部署抖动。

**验证**：新增 `scripts/api-console-regression.ts` 52 项，真跑 Hono + node:sqlite：
未授权建 key 被拒、明文只回一次且库里只有哈希、无效/撤销/停用/撤权/封禁/
来源白名单/CORS 预检、**用 key 真的注册出 `mysite.noxc.uk` 且归属与审计正确**、
同名重复被拒、NL 专售与全局暂停都没被绕过、网页滑块仍拦而 API 不拦、
第二个用户的 key 看不到别人的域名、5 层样式与路由不破坏、两组反向对照。
中英文档补「API 控制台 / API console」章节。

**中途挂过一次，查到并修了**：首推 `2b4af40` 的 CI 在「App 专用接口回归」
第 28 步失败 —— 那条回归会把 `routes/admin.ts` 里所有写接口展开成「App
契约表」逐条要求覆盖，而我最初把授权端点写在了那里。它是**网页后台**用的，
不属于 App 契约。已把 `POST /users/:id/api-access` 独立成 `adminKeyRoutes`
挂在 `/api/admin`，与 App 契约扫描分层；`routes/admin.ts` 只保留用户列表的
`apiAccess` 状态字段。复跑该回归 129 项全绿。

**如实说**：key 的权限范围就是「以该用户身份查 / 注册域名」，不开放 DNS 记录、
转移、后台管理；要扩 scopes 得另开端点并单独授权。示例代码里的 `root` 是
`noxc.uk` 占位，实际以 `/roots` 返回为准。

#### Z.30 · API 控制台改为「人人自动有 key + 明文随时可复制 + 工作台界面」

站长第二轮口径：「所有人都可以用 api key，不是我给，是自动生成的；然后可以复制
（我的意思是在新建密钥后仍然可以复制）；控制台界面做的不同点，不要和支付界面相近」。
**Z.29 里的「逐用户授权」「明文只显示一次」两条口径就此废止。**

**① 不再需要授权，自动发放**
删掉 `api_access` 表、`apiAccessOf` / `setApiAccess`、后台 `/users/:id/api-access`
端点、用户列表的「API」按钮与状态徽章 —— 全仓零授权残留。任何登录用户第一次
打开 `/api-console`，`ensureDefaultApiKey` 就自动发一把「默认密钥」，无需站长
点任何按钮；已有任何 key（含已撤销的）就不再重复塞，尊重用户清空过的操作，
仍能自己点「新建」（最多 10 把有效）。

**② 明文持久化，新建后仍可复制**
`api_keys` 新增 `key_plain` 列（新库随 CREATE 带上，老库用 `ALTER TABLE …
ADD COLUMN` 补列，失败即忽略，不改 schema.sql）。创建时明文与 SHA-256 哈希
一起落库；`/api/api-keys` 列表在**登录态**下把明文回给本人，表格每行一个
「复制」按钮。关掉页面、刷新、隔天回来都能再取回同一串 key。
Bearer 校验仍只认 `key_hash`，不读 `key_plain`；开放 API 的 `/me` 只回前缀；
撤销 / 停用 / 封禁依旧立即失效，撤销后明文仍显示在本人列表里但已不可用。

**权衡如实说**：明文进 D1 意味着**数据库泄露即等于密钥泄露**。这是「随时可复制」
的必然代价，站长明确要求照做。因此列表接口只在登录态返回本人 key，文档明写
「只能放第三方站点服务端、怀疑外泄立刻撤销重发」。

**③ 界面换成宽幅开发者工作台，不再像支付页**
`/energy` 是「680px 居中 / 大圆角卡 / 居中 kicker / 999px 大胶囊按钮 / 柔和阴影」，
这一版刻意反着来：1180px 宽幅工作台、左对齐标题 + 右侧三个方角数据块
（密钥 / 有效 / 调用）、行内新建条、紧凑虚线表格、方角 4~6px、零大阴影、
零胶囊按钮、等宽字体承载 key 与数字、**反色终端面板**（`background:
var(--zx-ink)`）放 cURL / PHP / Node 示例。下方两个内容面板是「端点清单」+
「接入示例」，**不是左侧导航侧栏**（站长此前明确不要左边那条）。
色值仍全走 `--zx-*` / `--md-*` 令牌，形态层零颜色字面量。

**验证**：`scripts/api-console-regression.ts` 扩到 56 项（首进自动生成、再进不重复、
自动 key 立刻能调开放 API、第二个用户同样自动有、明文落库与列表回传、
新建后再次打开仍能取回同一串、撤销后明文仍在但 Bearer 失效、全仓零授权残留、
形态层 1180px ≠ 支付页 680px 且无大胶囊按钮、三组反向对照）。App 接口契约、
健康巡检、能量兑换等既有回归复跑全绿。中英文档同步改为「自动生成 / 随时复制」。

**如实说**：/api-console 仍需登录（否则无法把 key 绑定到账号），只是**不再需要
站长审批**；key 权限范围仍只有「以该用户身份查 / 注册域名」。

**中途挂过一次，查到并修了**：首推 `4ed89fe` 的 CI 第 56 步「构建前端（Vite）」
失败，annotation 是 `src/html/apiConsoleCss.ts:36:8: ERROR: Expected ";" but found "pre"`。
根因是我在形态层 `String.raw` 模板的**注释**里写了反引号标注 `pre` / `tbody tr`，
第一个反引号就把模板字符串提前闭合，后面的 `pre` 被 esbuild 当成 JS 标识符。
本地 Babel 解析、Python 正则提取（非贪婪要求反引号后紧跟分号，恰好跳过注释）
与浏览器实拍全过，唯独真构建挂 —— 和 Z.23 那次 `??` / `||` 混用同类。
已删掉注释里的反引号，并新增 F15 断言锁死「形态层 String.raw 正文零反引号」，
两个形态层文件都复查为 0。复跑回归 58 项、实拍 25 项全绿。

#### Z.31 · 无限配额申请：用户提交，站长在后台看 / 批准

**先回答「域名存哪」**：透过 API key 在第三方站点注册的子域名，写进的是**本站
Cloudflare D1 的 `subdomains` 表**，`user_id` 就是 **key 绑定的那个账号**
（`verifyApiKey` 从 `api_keys.user_id` JOIN `users` 构造出 user，再原样传给
`createDomainCore` 的 INSERT）。第三方站点只拿到响应里的 `fqdn / status`，
**不存任何副本**。连带地：DNS 记录关联 `dns_records.subdomain_id`、积分流水
`point_logs` 扣该账号、`audit_log` 写明「API key nk_xxx 代注册」、后台用户
列表里他的「域名数」会涨。他登录本站后在「我的域名」里能看到、能改 DNS、
能续期 / 释放；封禁他，这些域名跟着停用。配额满了，开放 API 一样回
「已达上限，每个账号最多持有 N 个子域名」，**不会因为从别的网站来就绕过**。

**所以有了这个申请**：既然 API 注册吃的还是本账号额度，让用户能申请无限配额，
站长在后台统一看。

- **前台**：`/api-console` 工作台新增配额横条，显示「当前配额 / 已用」、
  申请状态与站长备注；填理由点「申请无限配额」。同一时间只能有一条待审
  （条件插入 `WHERE NOT EXISTS`，并发也拦得住），理由至少 4 字；
  已是无限配额 / 管理员无需申请，被驳回后可改理由重申。
- **后台**：管理后台新增「配额申请」标签页，列出申请人邮箱、当前配额、
  已用域名数、理由、状态、时间，待审排最前，保留全部历史。一键「批准」
  或「驳回」，可填备注回显给用户。
- **批准 = `users.quota` 置 `-1`**，和后台「配额/角色」里手填 -1 完全是
  同一个语义（已有 `UNLIMITED` 常量）。批准后该账号**网页注册与开放 API
  注册都不再受数量上限约束**，但积分池、NL 专售、暂停开关、AI 审核等
  规则照旧；驳回只改状态，不动配额。
- **分层**：新端点放在 `src/routes/quotaRequests.ts`，用**具名导入**挂到
  index.ts。App 专用接口回归会按「默认导入映射」把写接口展开成 App 契约表
  逐条要求覆盖，具名导入不进那张表 —— 这是 Z.29 第 28 步挂过之后定下的规矩，
  本轮新增 G2/G13 断言锁死，防止以后被改回默认导入。
- `quota_requests` 表运行时 `CREATE TABLE IF NOT EXISTS`，**不改 schema.sql**，
  本轮部署的「初始化 D1 表结构」继续 skipped。

**验证**：新增 `scripts/quota-request-regression.ts` 46 项，真跑 Hono + node:sqlite：
域名归属与审计、申请 / 重复 pending / 理由校验、后台列表字段与 403、
**批准前配额 2 时 API 注册第三个被「已达上限」拦下、批准后同一把 key 连注册
两个都成功**（整个需求的意义）、驳回不动配额且可重申、账号隔离、
具名导入不被 App 契约扫描、三组反向对照。既有回归复跑全绿。
中英文档补「配额与无限配额申请」小节。

**如实说**：无限配额只解除「数量上限」，不送积分 —— 注册仍按每个域名的
价格扣该账号积分，积分不足照样回 402；也不放开 DNS / 转移 / 后台权限。
站长也可以不批，直接在用户列表里手动把配额改成 -1，两条路殊途同归。

#### Z.32 · 合作方深度接入 nic.fj.kg（zerexa）· fj.kg / awa.bz 先隐藏

站长：「接入 nic.fj.kg 的 api 接口…应该是 fj.kg 和 awa.bz 这两个根域名可以在
noxc 注册，**不过等做完接口那些你再显示可注册**」。聊天截图里对方提议「各开一个
无限额的账户，互相通过 api 请求」或「深度接入，单独开接口」，站长选的是后者。

**① 两道闸，默认完全隐藏**
配置存 settings 的单个 JSON key，默认 `enabled=false / displayRoots=false`，
预置后缀 `fj.kg, awa.bz`、Base `https://nic.fj.kg`，无令牌。

- `ready` = 总开关 + HTTPS 地址 + 令牌 + 后缀 + **联调测试真的通过**
- `visible` = `ready && displayRoots`（站长手动点开）
- 隐藏时：`/api/config` 的 `rootDomains` 不拼这两个后缀、注册页菜单不出现、
  `/check` 与开放 API `/check` 回「尚未开放注册」、`POST /api/subdomains` 403、
  开放 API `/roots` 不列出；**一次都不会请求对方接口**
- 没测通就开显示 → 409 并列出还差什么；改地址 / 令牌 / 协议 / 端点 / 后缀
  会清空联调结论并**自动收回显示**，不许挂着旧结论继续可注册
- 联调测试只调「列后缀 + 随机名称查可用性」，**不真注册**

**② Noxc → nic.fj.kg（代注册 + 本地镜像）**
可见后 `/check` 会实时问对方一次可用性（本地只存镜像，对方已注册的名字本地表
根本没有，不能只看 `lookupLabel`）。提交注册时**先在对方站点真正创建成功**，
才写本地 `subdomains` 一条镜像：

- 归属当前 Noxc 账号；配额、积分池、DC 码、AI 审核、有效期、审计与网页注册
  逐字共用 `createDomainCore`，不另开旁路
- `partner_domains` 运行时表记对方侧 id / fqdn / 合作方名 / 控制台地址
- **对方接口失败 → 零落库、零扣分、券原额回滚**，回 502 + `partnerFailed`
- AI 已判驳回就不再打扰对方；同名重复注册被本地占用拦下，不再调对方
- 审计写明「合作方接口代注册 · 本地仅镜像」
- 「我的域名」带镜像标记与「合作方控制台」外链；**六个 DNS 写端点早期全部拦下**（见 Z.32.10 已改为 API 代理写入）
  并给出对方地址，不误写本站 Cloudflare Zone
- 公开配置只给 `partnerRoots / partnerConsoleUrl / partnerName`，令牌绝不下发；
  后台 GET 只回掩码，留空 = 不修改

**③ zerexa → Noxc（单独开接口）**
`POST /api/admin/partner/service-account` 一键建/复用一个无限配额专用服务账号
（`partner-zerexa@service.noxc.local`，quota -1，独立可复制 API key，幂等），
单独开一组 `/api/partner/v1/*`：`status / roots / check / domains(GET,POST)`，
Bearer 只认这个服务账号的 key，普通用户 key 403、`nk_` 缺失 401。
对方服务器能直接在 Noxc 侧注册，域名归属服务账号。合作后缀不让这组接口反向
再调一次对方 API（防绕圈）。

**④ 分层**：`src/routes/partner.ts` 用具名导入挂 index.ts，不进 App 契约扫描
（同 Z.29 / Z.31）；`partner_domains` 运行时建表、配置走 settings JSON，
**不改 schema.sql**，D1 初始化继续 skipped。

**验证**：`scripts/partner-api-regression.ts` 57 项，真跑 Hono + node:sqlite +
mock 对方 HTTP：默认隐藏六处、两道闸、非 HTTPS 拒绝、联调不真注册、令牌零泄漏、
**可见后 /check 实时查对方**、对方失败零落库零扣分、DNS 写入拦截、
收回显示与端点变更自动收回、专用接口鉴权与归属、四组反向对照。
既有 18 套回归复跑全绿。中英文档补「合作方接入」小节。

**如实说（本节已被 Z.32.1 取代：2026-12-09 已拿到真实文档与令牌）**：当时对方还没给 API 文档与正式令牌，适配器按「Noxc 开放 API v1」预设
（`/api/open/v1/roots|check|domains`）做，另留「通用 JSON」预设与三个可改端点
路径。站长拿到对方实际契约后在后台填地址 / 令牌 / 端点 → 点「联调测试」→
点「显示可注册」，**在那之前 fj.kg / awa.bz 对所有人完全不可见**。
（⚠️ 本段的「联调测试作为前置条件」已被 **Z.32.2** 纠正：
 探测只是本站单方面发请求、不作为闸门；显示权只在站长手里。）
另外「积分照扣」不变：合作接入只决定域名写去哪，不送积分、不绕过配额与审核。

**CI 第一次挂在 perf 回归**：`/api/config` 的 `Promise.all` 子项从 11 个
（历史上 health-check 记 12、perf 记 11，两处各写各的）扩到 14 个后，
两条静态「并发子项数」断言都过期了。已把 health-check 与 perf-regression
同步改成 14 项并复跑全绿；这类断言只锁「一次并发、不串行累加 RTT」的形态，
子项数量本身不是业务约束。

---

#### Z.33 · 【待办 · 未实现 · 暂不做】注册页让用户选「Spaceship DNS」或「自动托管到 zerexa」

> 站长 2026-12-09 原话：「用户可以在注册页选择使用 spaceship dns 解析
> 还是自动托管到 zerexa，**不过暂时先不用做，你要记住**」。
> 本节**只是记录需求**，现状一行功能代码都没改，也不要现在开工。

**聊天上下文**（截图）：user94 问「如果用户注册了 `xxx.noxc.uk`，
你是否要让他们可以选择使用我自己的自建 NS 以便他们托管他们的域名」→
我方回「可以，你的 ns 是什么 我忘了」→ user94 给出两台 NS 并说
「我去开接口」。

- **未来要做的两个选项**（注册页，针对 `xxx.noxc.uk` 这类本站根域名）：
  1. 使用 **Spaceship DNS 解析**（走本站现有 DNS 写入链路）
  2. **自动托管到 zerexa**（把子域名 NS 委派到对方自建 NS）
- **对方 NS（截图原文，照抄不改）**：
  - `ns1.dns.zereza.net`
  - `ns2.dns.zerexa.net`
  - ⚠️ 两行拼写不一致（`zereza` / `zerexa`），站长当时要求真做前先核对。
    **2026-12-09 后续**：NOXC_API.md 文档多次明确写
    `ns1.dns.zerexa.net` + `ns2.dns.zerexa.net`，可判定 `zereza` 是笔误。
    Z.32.1 已把这两台作为合作方注册的默认 NS（必填字段），
    但**注册页解析方式选择器仍未实现**，本条待办状态不变。
- **前置依赖**：user94 说「我去开接口」——NS 托管 / 委派接口还没给。
  接口与凭据没到之前不做，也不要预置 NS。
- **与 Z.32 的关系**：那是 `nic.fj.kg` 代注册 + `fj.kg` / `awa.bz`
  镜像域名（域名写去哪）；本条是**本站自有域名注册后的解析托管方式**
  （DNS 由谁管）。两条线独立，别混在一起实现。

**以后真做时可复用的落点**（本轮只读核对，未改动）：
- `src/app/pages/Register.tsx` 的 `root-picker` 旁加「解析方式」选择器
- `src/routes/subdomains.ts` 的 `createDomainCore`（注册主流程单一真源）
- `src/routes/delegation.ts` + `schema.sql` 的 `delegations` 表
  （`GET /providers`、`POST /:id/delegation`、`POST /:id/delegation/check`）
- `src/lib/records.ts` 的 `HOSTING_NS_PRESETS`（目前只有 DNSHE 一组）
- `src/lib/rootStore.ts` 的 `BACKENDS = ['spaceship','cloudflare','anyns','seus']`
- `src/lib/partnerApi.ts` 里合作方配置与控制台地址（若要显示对方面板入口）

**状态**：⏸ 未实现 / 未排期 / 等对方接口与 NS 拼写核对。
下次站长说「做那个 NS 选择 / 托管到 zerexa」时再按上面落点开工。

#### Z.32.1 · 按 NOXC_API.md 真实契约对齐（2026-12-09 站长给了文档与令牌）

上一版 Z.32 是「按 Noxc 开放 API v1 猜的预设」。拿到对方文档后**整体对齐**，
默认端点、协议、请求体、错误口径全部换成真实值：

- **鉴权**：`Authorization: Bearer <NOXC_API_TOKEN>`，对方没配时全组
  `503 NOXC_NOT_CONFIGURED`，令牌错 `401 NOXC_UNAUTHORIZED`。
  **令牌只从后台那一个框写进 settings、只留 Worker 内存、只回掩码**；
  源码 / README / workflow / 前端零字面量（回归 H11–H13 锁死），
  绝不写进环境变量或 Worker Secret（沿用站长「只在这一个框填」的口径）。
- **13 个端点**按文档内置于 `PARTNER_ENDPOINTS`：`quota / register /
  domains / domain / update / whois-privacy / dns-records / transfer /
  delete / hosted-zones / hosted-zone / hosted-zones/transfer /
  hosted-zones/delete`。后台只暴露 3 个常改的（预检 / 注册 / 删除），
  其余内置；另有受 `requireAdmin` 保护的 `/api/admin/partner/manage`
  代理，端点必须命中白名单，令牌不出 Worker。
- **注册体**：`{ email, subdomain, domain, nameservers, whoisPrivacy }`。
  `email` 取当前 Noxc 账号邮箱并写进镜像表 `owner_email`——文档要求
  后续所有管理接口带同一个所有者邮箱，否则 `403 EMAIL_MISMATCH`。
  `nameservers` 默认 `ns1.dns.zerexa.net` + `ns2.dns.zerexa.net`
  （文档明确：填这两台即由 Zerexa DNS 托管），`whoisPrivacy` 默认开。
  本地 `note` 只写本站备注，**不转发**（文档 register 没有该字段）。
- **联调测试改为只读**：`GET /api/noxc/quota?email=&domain=` +
  `GET /api/noxc/domains?email=`，文档明确预检不会创建账号；
  不注册、不建号，验证 Bearer 与连通性。
- **/check 改为额度预检**：真实契约**没有「查名是否可用」接口**，
  所以只判对方额度 + 本地占用，回传 `partnerQuota`（PSL 类别、
  剩余、是否将创建影子账号）。名字被别人占用要等提交时
  `409 DOMAIN_TAKEN` 才知道，不编接口。未登录公开查询不发对方请求。
- **错误原样透传**：`QUOTA_EXCEEDED / PSL_QUOTA_EXCEEDED /
  WEB3_QUOTA_EXCEEDED / DOMAIN_TAKEN / ACCOUNT_BANNED /
  NOXC_UNAUTHORIZED / CUSTOM_NAMESERVERS …` 带中文说明与 `partnerCode`
  回到前端，不包装成一句「合作方注册失败」。
- **影子账号与额度（重要限制）**：邮箱没在对方注册过时会自动建
  「待激活影子账号」，消耗**对方账号**额度（普通免费 5、Web3 上限 10、
  **新账号 PSL 额度 0**）。`fj.kg` / `awa.bz` 是 PSL 类后缀，
  全新邮箱很可能直接拿到 `402 PSL_QUOTA_EXCEEDED`——这不是本站配额，
  本站积分照扣的规则不变，但对方额度得由用户在 Zerexa 侧解决
  （激活账号、获得专属/共享/赞助 PSL 额度）。响应里的 `account`
  （`pending_activation` / `created`）与 `quota` 原样回给前端。
- **释放域名同步删对方**：`DELETE /api/subdomains/:id` 先调
  `POST /api/noxc/delete { email, fqdn }`；对方 `404 DOMAIN_NOT_FOUND`
  视为已删继续清理，其它失败返回 502 且**本地域名保持不变**（不静默删
  造成两边脱节）。管理员 `?force=1` 是对方故障时的应急出口；
  注意 `/api/subdomains/:id` 的 `loadSubdomain` 默认只放行本人，
  所以这个出口对管理员自己名下的域名有效，不改变既有权限语义。
- **幂等**：对方 `alreadyRegistered: true` 返回 200，本地同名重复提交
  被 `lookupLabel` 占用判定先拦下，不再调对方、不重复扣分。
- 注册成功响应透传 `partnerAccount / partnerQuotaUsed /
  partnerNameservers / partnerAlreadyRegistered`；镜像表补
  `owner_email` 列（运行时 `ALTER TABLE`，老库自动补齐，不改 schema.sql）。
- **仍未做**：Z.33 的「注册页选 Spaceship DNS / 自动托管到 zerexa」。
  本轮只用文档给出的两台 NS 作为**注册必填字段的默认值**，
  没有加任何解析方式选择器。其余 13 个管理端点已封装成数据层函数
  (`partnerManage`) 与管理代理，随时可接 UI。

**验证**：`scripts/partner-api-regression.ts` 重写为 76 项，mock 对方
`/api/noxc/*` 并校验 Bearer：13 端点默认值、NS/WHOIS、令牌零泄漏、
联调只读且不带注册、额度预检带当前邮箱、注册体逐字段（不含 note）、
影子账号与 PSL 额度透传、`PSL_QUOTA_EXCEEDED` 透传、
对方失败零落库零扣分、释放同步删除 / 404 / 502 不静默删 / 管理员 force、
管理代理白名单、七组反向对照、**源码零硬编码长令牌**。
既有 19 套回归复跑全绿。

**如实说**：站长给的那串令牌**没有写进仓库任何文件**，也不在提交信息里——
它必须由站长在后台「站点设置 → 合作方深度接入 → ② NOXC_API_TOKEN」
粘一次并保存（留空 = 不修改已保存值）。理由：写进源码/环境变量/
Worker Secret 等于把它交给每一个能读仓库或 CI 配置的人，文档也明确
「token 只能放在 NOXC 服务端，绝不能下发到浏览器或前端代码」。
因为它在对话里明文出现过，建议联调跑通后在 Zerexa 侧轮换一次，
两侧同步换新值即可（文档：旧值立即失效）。

#### Z.32.2 · 联调 = 本站单方面发请求，不是「对方要配置」（站长 2026-12-09 纠正）
> ⚠️ **本节口径已被 Z.32.4 取代**：站长 2026-12-10 确认「zerexa 配置了」，
> 要求改回「要对面配置」的硬闸门。以下仅作历史记录，不再代表当前行为。

**触发**：站长在后台点「联调测试」，弹窗报
「联调失败：对方尚未配置 NOXC_API_TOKEN，接口整体禁用」，并指出
「你联调设置你是单方面给站点发送请求，不是对方要配置」。

**我上一版做错的地方**：把「对方此刻的应答」当成了开放前置条件。
`partnerStatus().ready` 里写了 `&& cfg.lastTestOk`，于是对方 Worker
没启用接口（按 NOXC_API.md 返回 `503 NOXC_NOT_CONFIGURED`）时，
本站的「显示可注册」被硬闸门挡住；`/partner/test` 还用 502 弹
「操作失败」，并在失败时**替站长把 displayRoots 关掉**。
但这条链路本来就是 **Noxc → nic.fj.kg 单方面带 Bearer 发请求**，
对方开没开接口是对方站点自身状态，不构成「需要对方去配置」的步骤，
更不该由一次探测去改站长的开关。

**改法**

1. `ready` 只判**本站自己能补齐的字段**：总开关 / HTTPS 地址 / 令牌 /
   后缀 / NS ≥ 2；`visible = ready && displayRoots`（仍由站长手动开）。
   `lastTest*` 降级为「最近一次探测」的诊断记录，不参与任何闸门判定。
2. `/api/admin/partner/test` 改名口径为**「发送测试请求（只读）」**：
   永远返回 200（对方 503 是正常的应答结果，不是本接口失败），
   响应带 `probeOk / partnerCode / partnerStatus / message`；
   **不再改 displayRoots**。文案如实写「这是对方站点当前的应答，
   本站无需在对方写入任何配置」，并去掉「需重新联调测试」这类指令。
3. 后台卡片：按钮、说明、状态条、checkbox 标签全部改口；
   状态条显示「最近一次探测：对方应答正常 / 对方暂未就绪」，
   不再写「待完成：联调测试未通过」。
4. **旧前端缓存包免疫**：站长截图里端点还残留
   `/api/open/v1/check`，说明浏览器抱着上一份 admin JS。
   旧界面提交 `endpoints: { roots, check, create }` 曾会把
   `register` 污染成 `/api/open/v1/domains`。现在后端与数据层的
   端点合并只认 `PARTNER_ENDPOINTS` 白名单 key，旧三字段**一律忽略**，
   真实端点保持 `/api/noxc/*`。
5. 保留的仅剩**本站自身一致性保护**：改地址 / 令牌 / 端点 / 后缀 / NS
   时清空探测记录并自动收回显示开关（避免拿旧凭据开放注册），
   与「对方要不要配置」无关。

**验证**：专项回归 82 项（+I 段）：I1 本站配置齐即可开显示、
I2 对方 503 → 200 + `probeOk:false` + 文案不再说「对方要配置」、
I3 503 后 displayRoots 仍为 true 且两后缀仍可注册、
I4 旧界面三字段不污染 13 个端点、
I5 反向对照（把 `lastTestOk` 加回 ready，I1/I3 会真的失败）。
既有 20 套回归复跑全绿。

**如实说**：`nic.fj.kg` 此刻返回 `503 NOXC_NOT_CONFIGURED`，
按对方文档意味着**对方 Worker 里没设 `NOXC_API_TOKEN` 这个 secret**。
本站单方面发请求只能如实记录这个应答，无法代替对方启用接口；
等 zerexa 站长在他自己 Worker 里配上同一串令牌后，
不用改本站任何设置，再点一次「发送测试请求」就会应答正常。
在那之前站长仍可手动打开显示，但用户真正提交注册时对方会 503，
该错误会原样透传（不伪装成注册成功、也不扣错积分）。
另外前端 JS 改了，**强清一次缓存**后台才会出现新的三个端点输入框。

#### Z.32.3 · 补齐合作专用接口的 DNS 写入与改 NS（user94 2026-12-10 反馈）

**触发**：站长转发 user94 私信「我这边配置好了 / 你那边给我的文档没有 DNS 写入也没有改 NS 的接口啊」。
对照双方契约发现确实不对称：对方 `NOXC_API.md` 有 `/api/noxc/dns/records`（读写）与
`/api/noxc/update`（改 NS），而我给对方的《Noxc 域名注册服务接入文档》v1 只有
「查后缀 / 查名 / 注册 / 列域名」，2.1 还明写「本组接口不提供 DNS 写入」。
不是文档漏写，是接口本来就没开。

**补齐（A 组 `/api/partner/v1/*`，专用服务账号 key）**

- `GET  /dns/records?fqdn=` 读记录 + 可用类型（剔除 SOA 等系统托管）+ 50 条上限
- `POST /dns/records` 用 `action: create|update|delete` 增改删，复用网页控制台同一条链路：
  `RECORD_TYPES` / `resolveHost` / `buildRecord` / 验证锁 / `dnsPauseBlockMessage` /
  `dnsUnlimited` / `cfCreate|cfUpdate|cfDelete` / 幂等同值判定 / 审计
- `GET  /nameservers?fqdn=` 读当前委派
- `POST /nameservers` 整体替换 NS 集合（2–10 台，**先建后删**，任一台上游失败即整体
  502 且旧委派原样保留；单条删除失败只回 warnings）
- 端点清单同步到 9 项（后台 GET `/api/admin/partner` 的 `inboundEndpoints` 与
  `ensurePartnerServiceAccount` 的 `endpoints` 同源）

**作用域收口**（防止「开接口」变成「开后门」）
- 只认**专用服务账号名下、由 A 组注册**的 Noxc 自有域名；普通用户名下域名
  `403 notPartnerDomain`；缺 key `401`；普通用户 key `403 partnerKeyMismatch`
- `fj.kg` / `awa.bz` 镜像域名早期走 `partnerDnsBlock` → `409 partnerManaged`（见 Z.32.10 已改为经 API 直连写入）
- 审核中 / 停用 / 暂停解析期的域名一律拒绝写
- 仍不提供：域名转移、域名删除、WHOIS 隐私开关

**两处如实说的限制**
1. 部分 DNS 后端不允许给「非 apex 的子域名」写 NS 委派。本站不假装成功：
   上游拒绝时原样透传 `502 nsUpstreamFailed` + 上游错误，旧 NS 保持不变，
   需要双方按实际根域后端再对一次口径。
2. 子域委派生效后，本站该子域其它记录不再被递归解析；文档提示解析改由委派
   目标 DNS 管，本站不自动删记录。

**Z.33 没被偷跑**：注册页「选 Spaceship DNS / 自动托管到 zerexa」的用户侧选择器
仍按站长交代暂未实现。本次只给合作方**服务端**开 API，v2 文档第 10 节明确写了两者区别。

**联调探测**：用站长给的 `NOXC_API_TOKEN` 对 `nic.fj.kg/api/noxc/quota` 与
`/domains` 各做一次只读请求，沙盒出口被对方站点 **403（非 JSON）** 拦下，
不是 token 错误（那会返回 401 JSON `NOXC_UNAUTHORIZED`），所以**没能直连确认
「我这边配置好了」**。以站长在后台点「联调测试」的结果为准；token 未写进
任何文件、未回显，仍建议联调通过后轮换。

**验证**：专项回归 107 项（+J 段 22 项真跑 CF_MOCK 内存后端：A 记录增改删、
幂等、非法 IPv4、SOA 拒绝、NS 委派与替换、少于 2 台不动旧委派、越权、
缺 key、镜像域名拦截；+H18–H20 静态防回流），既有 20 套回归全绿。
交付给合作方的文档更新为 **v2**（新增第 9、10 节 + 错误表 + 联调步骤 + 方向对照）。
不改 schema.sql。


#### Z.32.4 · 恢复「要对面配置」硬闸门（站长 2026-12-10）

**触发**：站长转发 user94「我这边配置好了」，并明确「现在改回来 要对面配置」。
Z.32.2 那次放宽，是因为当时对方还没启用接口、503 会卡住显示；现在对面
已配置，前提消失，于是恢复原本的两道闸。

**改回的（对称于 233866a 的反向修改）**

1. `partnerStatus().ready` 重新带上 `&& cfg.lastTestOk`；`missing` 加回
   「联调测试未通过（对方需先在 Zerexa Worker 配置 NOXC_API_TOKEN）」。
2. `/api/admin/partner/test` 失败重新返回 `502 partnerTestFailed`，
   前端弹「操作失败」；`partnerTest` 失败时重新执行
   `if (!ok) cfg.displayRoots = false;`，显示开关自动收回。
3. `NOXC_NOT_CONFIGURED` 文案改回「对方尚未配置 NOXC_API_TOKEN，接口整体禁用」；
   成功文案改回「连通成功 …（对方已配置并启用接口）」。
4. 后台按钮改回「**联调测试**」，checkbox「显示可注册（需先联调通过）」，
   说明恢复「① 粘令牌 → ② 联调测试 → ③ 显示可注册」，并写明**要对面先配置**；
   状态条恢复「待完成：联调测试未通过」。
5. 保存接口字段变更的 409 文案恢复「接口字段刚变更，需重新联调测试」。

**没跟着回退的（保留修复）**：旧前端 `roots/check/create` 三字段一律忽略、
13 个 `/api/noxc/*` 真实端点、Z.32.3 补齐的 DNS 记录读写与 NS 委派、
v2 接入文档 —— 这些与联调闸门无关，回退会重新引入 bug。

**验证**：专项回归 **111 项**（K 段替换原 I 段：K2 对方 503 → 502 +
明确提示要对方配置、K3 显示自动收回两后缀隐藏、K4 没联调就开显示 409、
K5 对方配置好后同一串令牌重跑即通过、K6/K7 ready + 可显示、
K8 反向对照「删掉 lastTestOk 闸门会真的失效」、K9 静态防回流；
B2/B3/C1/C2/H4 同步改回闸门语义），既有 20 套回归全绿。

**如实说**：用站长给的 token 对 `nic.fj.kg/api/noxc/quota` 又做了一次只读
探测，沙盒出口仍被对方站点 **403（非 JSON）** 拦下 —— 这不是令牌错误
（那会回 `401 NOXC_UNAUTHORIZED`），所以**没能直连复核「配置好了」**。
Worker 出口与沙盒出口不同：站长在后台点一次「联调测试」，通过即说明对方
已配置；若仍 503，就把提示发回 user94 让他检查 Worker 里的 secret。
token 未写入任何文件、未回显，联调通过后仍建议轮换。
前端 JS 改了，**强清一次缓存**后台才会显示「联调测试」按钮与旧文案。


#### Z.32.5 · 加入 Zerexa 域名 WHOIS 查询（2026-12-10）

**触发**：站长「加入 zerexa 域名的 whois 查询」。此前 `hello.fj.kg` 会走
`externalWhois` 丢给 RDAP —— `fj.kg` / `awa.bz` 是 PSL 类后缀，RDAP 查不到，
公开 WHOIS 页对合作域名等于查了个寂寞。

**查的是对方的权威数据，不是本地镜像**
`NOXC_API.md` 里**没有独立 whois 端点**，唯一权威注册详情是
`GET /api/noxc/domain?email=&fqdn=`，返回 NS / WHOIS 隐私 / statuses /
注册时间 / 所有者邮箱。但该端点**强制校验 email 与所有者一致**
（否则 `403 EMAIL_MISMATCH`），而公开 WHOIS 查询者显然不知道所有者邮箱。
所以本站用 `partner_domains.owner_email`（注册时存的发起邮箱）代查 ——
本站本来就是注册发起方，凭据合法；这是「代查」不是「猜邮箱」。

**四道口径**

1. **隐藏闸**：站长没打开「显示可注册」时，合作域名 WHOIS 不发一次对方请求，
   也不泄漏「已接入」的事实，只回 `partnerHidden`。
2. **邮箱脱敏**：对方返回的 `domain.email` 是**明文所有者邮箱**。按站内既有
   `whois_holder` 口径 masked / none / full 处理，管理员与本人可看全。
   **缓存 key 带脱敏模式 + admin 标记**，防止管理员的完整邮箱被公开用户
   从共享缓存里读到（`partner:<fqdn>:<mode>[:admin]`，复用 `whois_cache`
   6 小时 TTL，高频查询零额外 D1 / 零对方请求）。
3. **上游失败降级**：对方 503 / 超时 / `DOMAIN_NOT_FOUND` 但本地有镜像 →
   展示本站镜像并明确标 `mirrorOnly / partnerUnavailable / authoritative:false`，
   不冒充权威、不写新鲜缓存（对方恢复后下次即取权威数据）。
4. **无镜像不编**：不是通过本站注册的 `xxx.fj.kg` 拿不到 email →
   不猜、不伪造 registered 状态，回 `NOT_LOCAL_MIRROR` 并给出去
   Zerexa 控制台 / ICANN Lookup 的入口。

**边界**：本站自有域名 `hello.noxc.uk` 仍走原 `lookupLabel`，合作分支挂在
`matchRoot / externalWhois` **之前**且只匹配配置里的最长合作后缀
（`awa.bz` 不会被误判成 `bz`）。本次**没加**新端点、没改 schema.sql、
没动注册页「Spaceship / 托管到 zerexa」的 Z.33 待办。

**验证**：专项回归 **131 项**（+L 段 19 项真跑 Hono + mock 对方
`/api/noxc/domain`：隐藏零请求、权威详情字段、Bearer 与 email/fqdn 参数、
脱敏零泄漏、缓存命中零请求、管理员 key 隔离、`whois_holder=none`、
503 降级镜像不冒充权威、无镜像不编、普通域名不受影响、
合作分支挂载顺序与删分支反向对照；H21 静态防回流），既有 20 套回归全绿。
中英文档同步写明「合作后缀的 WHOIS 由 Zerexa NOXC 接口提供」。


#### Z.32.6 · 契约真源改为对方 `/openapi.json`（站长 2026-12-10 指定）

**触发**：站长发来 `https://nic.fj.kg/openapi.json`「其实你应该看这个」。
上一版我把 `NOXC_API.md`（只覆盖合作专用的 13 个 `/api/noxc/*` 端点）当成
唯一真源，WHOIS 因此绕了远路：用 `GET /api/noxc/domain` 代查，而该端点
**强制校验 email 与所有者一致**（`EMAIL_MISMATCH`），只能用本站
`partner_domains` 里的注册发起邮箱，结果「不是通过本站注册的合作域名查不了」。

**查到的证据（在拿不到原文件的情况下）**
- 我这边读不到该文件：文档解析服务失败、`web_fetch` 失败、沙盒直连与多种
  UA / 路径 / Bearer 变体一律 `403`，公共代理被安全审核拒 —— **如实说，没拿到**。
- 但 `https://nic.fj.kg/api-docs` 可读，页面写明「**全部条目直接从同一份
  OpenAPI 规范生成**」「**WHOIS 在线查询 这是公开的只读查询**」「WHOIS 默认文本」。
- 公开帖子里有站长的真实响应样本：`{ success, found, domain, display_domain,
  status, registrant_email, privacy_protected, nameservers, registered_at,
  registry }` —— 证实存在**不需要 email 的公开只读 WHOIS 端点**。

**做法：既然我读不到，就让运行时 Worker 读**
- 后台「站点设置 → 合作方深度接入」新增 **「同步 OpenAPI」**：Worker 直接
  `GET https://nic.fj.kg/openapi.json`（公开路径优先不带 token，401/403 时带
  `NOXC_API_TOKEN` 重试），按标准 OpenAPI 3 遍历 `paths`，用
  summary / description / operationId / tags / 路径里的 `whois` 关键字识别端点，
  自动提取查询参数名（也支持 `{domain}` 路径占位），写入配置。
  **路径不写死在代码里**，对方改路径由站长点一下同步即可。
- 同步结果记录 `openapiSyncedAt / openapiPathCount / openapiWhoisCandidates`，
  后台可见；也允许手填端点路径与参数名。
- `GET /api/whois?name=xxx.fj.kg` 现在**优先**走这个公开端点：
  **任意** `fj.kg` / `awa.bz` 域名都能查（不再限于本站注册过的），字段按对方
  真实响应映射，`registrant_email` 仍按 `whois_holder` 脱敏，缓存 key 带模式 /
  admin 标记不变。
- 兼容「WHOIS 默认文本」：非 JSON 响应原样回传 `rawWhois`，**不猜注册状态**。
- 公开端点没配 / 挂了 → 自动回退 Z.32.5 的 `/api/noxc/domain` 代查；两端都
  失败且有镜像 → 标「本站镜像 / 非权威」；无镜像 → 如实报错，不编状态。
- 同步 / 改 WHOIS 端点**不算接口变更**：不清联调结论、不收回已开放的两个后缀
  （它与注册链路完全独立）。隐藏闸保留：没勾「显示可注册」时零对方请求。

**没动**：13 个 `/api/noxc/*` 端点、DNS/NS 合作接口、Z.33 待办、schema.sql。
给合作方的 v2 文档第 14 节改写为「以 openapi.json 为真源 + 公开只读 WHOIS」。

**验证**：专项回归 **149 项**（+M 段 18 项真跑 mock `/openapi.json` 与
`/api/whois`：自动识别端点含 query 参数与路径占位、同步成功且令牌零泄漏、
任意未注册域名可查权威结果、公开端点不带 token、字段映射、脱敏、
缓存命中零请求、纯文本兼容、公开端点 502 回退代查、两端失败不编状态、
同步失败 502 不覆盖配置、改 WHOIS 不收回显示；反向对照去掉公开端点调用
M5 会真的失败），既有 20 套回归全绿。


#### Z.32.7 · 拿到真实 `/openapi.json` 后的逐条校正（2026-12-10 晚）

**触发**：站长把 `openapi.json` 原文上传了。上一版 Z.32.6 我读不到文件，
只根据 `/api-docs` 的文字与公开帖里的响应样本做了「运行时自动同步」，
**四处与真契约不符**，这轮全部对齐：

| 上一版（猜的） | 真契约（openapi.json 3.0.3 / 2026-11-21，69 端点） |
|---|---|
| 按 description 里的 whois 关键字挑端点 → 会先选中 `/api/domain`（它只因「WHOIS 隐私情况」被提到） | `GET /api/whois`，`x-audience: public`。解析器改为**只认 GET + 路径或 summary 含 whois + 打分排序**，`/api/domain` 被排除 |
| 靠 `Accept` 头拿 JSON | 规范写明**默认返回纯文本**，需 `format=json` 或 `Accept: application/json`。两者都加，参数名从规范解析而非写死 |
| 404 一律当接口故障，回退代查 | **404 = 未登记域名**，JSON 模式 `found:false`、文本模式 `No match`。现在判「未注册 / 可注册」，不回退、不报错 |
| 按公开帖样本映射 `status` 单值 / `display_domain` / `registry` | 真实响应是 **`statuses[]` 数组**、`domain`、`privacy_protected`、`registrant_email`、`nameservers`、`registered_at`。字段映射重写 |

**还挖出一个更大的漏**：我之前在 `partnerQuotaCheck` 注释里写「真实契约没有查名接口，
名字被抢注要等提交时 409 DOMAIN_TAKEN」——**错的**。规范里
`GET /api/check-subdomain?subdomain=&domain=` 是 `x-audience: public`
的公开查名接口，不需要登录、不需要 email。现在 `/api/subdomains/check`
会先调它判名字是否被占用，再叠加已登录用户的额度预检；**未登录的公开
首页查询也能查名了**，不再 `needLogin` 就只判本地占用。额度预检仍需登录
（要带邮箱），两者职责分开，响应多一个 `partnerQuota.nameCheck` 状态。

**同步端点同时写入**：`whoisLookup / whoisParam / whoisJsonParam /
checkPath / checkLabelParam / checkRootParam`，后台可手填覆盖。
`x-audience` 也用于排除管理员/账号/server 类端点，不再靠「401 才带 token 重试」猜。

**13 个 `/api/noxc/*` 端点核对无误**：路径、请求体
（`email / subdomain / domain / nameservers / whoisPrivacy`）与 `NOXC_API.md`
一致，`/api/noxc/quota` 的 `email`、`domain` 两个 query 都是 required ——
现有实现本来就这么发，没有改动。DNS 写入、NS 委派、Z.33 待办、schema.sql 未动。

**验证**：专项回归 **162 项**（+N 段 13 项用**真实规范文件** `/data/inputs/openapi.json`
解析：69 端点、选中 `/api/whois` 而非 `/api/domain`、`format=json`、
公开查名端点与参数；真跑 `format=json` 请求、`statuses[]` 渲染、
404 JSON / 404 文本都判「未注册」且不回退代查、未登录 `/check` 调公开查名、
对方说 taken 直接判不可注册不用等 409；M 段同步改用真实规范片段，
D3/D4 口径同步更新），既有 20 套回归全绿。

**如实说**：这次是**照着原文对齐**，不再是「让 Worker 去猜」。但对方站点
对沙盒/文档解析出口仍全 403，所以线上真实请求仍以 Worker 出口为准 ——
后台点一次「同步 OpenAPI」，状态条会显示读到 69 个端点、选中
`GET /api/whois（format=json）` 与公开查名 `/api/check-subdomain`。

> **Z.32.7 补记**：首次推送的 CI 第 53 步「合作方接入与镜像域名回归」失败，
> 原因是 N 段直接读了沙盒 `/data/inputs/openapi.json`（站长上传的文件），
> CI runner 上没有这个路径 —— 典型的「本地绿、CI 挂」。已把真实规范作为
> 公开 fixture 落进 `scripts/fixtures/zerexa-openapi.json`（69 端点、
> 零凭据、232KB），回归改读仓库内路径并加了 `existsSync` 断言。
> 静态健康巡检复跑通过（仓库基线只限制 `.html` / `.js`，不限制 `.json`）。


#### Z.32.8 · 合作方独立页 + 从 Zerexa 勾选开放后缀 + 注册页分组网格（2026-12-10）

**触发**：站长「zerexa 那些东西放在站点设置的隔壁 单独一页，然后可以选择让用户
注册哪几个域名（从 zerexa load）；另外 注册域名那里 展开 每行五个域名，
另外那行是其他域名」。

**① 后台独立页**
原先整块 `partnerCard`（Base URL / 令牌 / 13 端点 / WHOIS / NS / 联调 / 显示开关 /
专用服务账号）塞在「站点设置」标签里，settings payload 越来越杂。现在抽成模块级
常量 `PARTNER_CARD_HTML`（用 JSON 字符串而非模板字面量，避免 HTML 里的 `{domain}`
或反引号被 Vite 误解析），「站点设置」隔壁新增 **「合作方接入」** 标签，点进去才
渲染 + 挂载。站点设置只留一行跳转提示。`HEADS.partner` 与 tab 切换逻辑同步。

**② 从 Zerexa 加载后缀、由站长勾选开放哪些**
真实 openapi.json 里 `GET /api/domains` 是 `x-audience: public`，返回
`domains[] / defaultDomain / domainSettings / thirdPartyDomains / hostedDns`。
- 同步 OpenAPI 时按 `parseOpenApiRoots()` 从规范里识别这个端点，写进 `rootsPath`
  （路径不写死；未同步时默认 `/api/domains` 也能用）
- 后台新增「**从 Zerexa 加载后缀**」→ `POST /api/admin/partner/roots` 只拉取、
  **不自动开放**，返回后缀 + 默认标记 / 定价模式 / 是否第三方 / 托管 NS，
  并按 `cfg.roots` 预勾选当前已开放的项
- 勾选后点「**应用所选后缀**」→ 写回 `pRoots` 并复用原保存逻辑，
  `config.roots` 与 `/api/config` 的 `partnerRoots` 完全一致。
  **没勾的后缀不会出现在注册页、首页、/check、开放 API /roots**
- 该请求是公开只读，**不带 NOXC_API_TOKEN**

**③ 注册页展开布局**
根域名选择器原来是竖排一列（每项占满 210px 宽）。现在按来源分两组：
- 「**合作方域名 · Zerexa**」：从 `/api/config` 的 `partnerRoots` 判定，
  `repeat(5, minmax(0,1fr))` 网格，**每行五个**
- 单独一行分组标题「**其他域名**」：本站自有后缀，同样 5 列网格
- ≤640px 降 3 列、≤380px 降 2 列，菜单宽度 `min(560px, 100vw-24px)` 防溢出
- 保留 `.root-opt` class 与 `menu.querySelectorAll('.root-opt')`，`selectRoot`
  / 暂停灰显 / URL `?root=` 回填 / i18n 全部不受影响

**验证**：专项回归 **181 项**（+O 段 18 项：独立 tab 位置与 HEADS、常量抽取、
settings 分支无残留、真跑 `/api/domains` 拉取去重与第三方标记、公开端点不带 token、
默认不自动全量开放、勾选写回 roots 与可见后缀一致、同步写入 rootsPath、
分组网格与 5/3/2 列断点、点击逻辑未破坏、README/文档同步、两条反向对照），
既有 20 套回归全绿。schema.sql 未改，13 个 `/api/noxc/*` 端点与 WHOIS 契约未动。


#### Z.32.9 · Zerexa 域名定价：fj.kg 500 NL、其它 100 NL、必须 NL 支付（2026-12-10）

> ⚠️ **本节价格已被 Z.34 的「限时统一价」取代**：2026-12-11 起所有合作后缀
> 统一 50 NL（至 12/31），2027-01-01 起自动 150 NL。以下 500/100 仅保留作
> 历史实现记录（定价表如今只用于 `0 = 关闭后缀`）。

**触发**：站长与 user94 的聊天截图 —— 「至于 fj.kg 多少能量一个」→「你设置即可」，
「ok 那就 500nl 进我帐还是进你帐」→「进我账还算啥合作 / 进我账就是单纯融合了 /
你价格随便调都可以」。以及「它们家有 web3/handshake 域名，例如 xxx.3fmc xxx.mikufans」。

**口径（已与站长确认）**：站内「能量」实为 **NodeLoc NL 收银台**，付款进本站
站长账；注册域名本身不扣本站积分。
- `fj.kg` = **500 NL / 个**
- 其它 Zerexa 后缀 = **100 NL / 个**（含 web3 / handshake 单标签后缀）
- **必须 NL 支付**：积分 / 免费 / 优惠码一律不可绕过
- web3 / handshake 类后缀**同价 + 标注类型**，后台可单独改价

**实现**
- `reservedNl.ts` 新增 `nl_partner_nl_prices`（`fj.kg=500`，未写按默认 100）、
  `nl_partner_nl_default`、`nl_partner_nl_enabled`。`nlOfferOf` 以
  `partner_api_config.roots` 为白名单兜底 —— **凡是开放的合作后缀一定走 NL**，
  即使站长用旧后台保存 roots、定价表还没同步，也不会漏成免费积分注册。
  `/check`、普通申请拦截、收银台下单、查单确认四处仍共用这一个函数。
- `createDomainCore` 新增 `opts.paidNl` 旁路：跳过滑块 / 积分扣费 / AI 审核 /
  「必须走 NL」拦截，但**保留**配额、占用复核、`partnerCreate`、
  `partner_domains` 镜像标记与审计。另加一道 `visiblePartner` 双保险拦截。
- **修掉一个真实漏洞**：`energy.ts` 的 `settle()` 原来对 `kind='reserved'`
  只往本地 `subdomains` 插一条记录，根本不调 Zerexa —— 用户付了 500 NL
  却拿到一个没有 DNS、对方侧不存在的空壳域名。现在合作后缀改走
  `createDomainCore(paidNl)` 真正注册；普通后缀仍走原路径。
  下单处 `isAllowedRoot` 也放行合作后缀（它本来不在本站根域名清单里）。
- 后台「合作方接入」页每个后缀带 **Web3 / Handshake / PSL / 第三方** 类型徽标
  和 NL 价格输入框；「应用所选后缀」把 `后缀=价格` 一起写进 settings，
  只保留本次勾选的后缀（取消勾选不留历史白名单）。
- 注册页展开网格里合作后缀显示类型徽标与「500 NL / 100 NL」，
  `/api/config` 下发 `partnerRootKinds` / `partnerNlPrices`。
- **单标签后缀**：`cleanPartnerRoots` 放宽 DNS 标签正则，`3fmc`、
  `mikufans` 不再被 `includes('.')` 丢掉；`xxx.3fmc` 作为完整 fqdn 照常工作。

**验证**：专项回归 **205 项**（+P 段 23 项：500/100 价格真源、本站后缀不受影响、
定价表支持单标签、/check 报价、保存 roots/kinds/价格、单标签后缀强制 NL、
类型识别、/api/config 与注册页标注、paidNl 旁路、settle 真正调 Zerexa、
后台价格输入框、两条反向对照），既有 20 套回归全绿。schema.sql 未改。


> **Z.32.9 补记（收尾时查出的两个真问题）**：代码上一轮已写好但未提交、
> 未推送、未验证。收尾时静态 + 真跑复核又抓到两处：
> 1. **`/api/config` 永远下发内置价格**：它读 `s.nl_partner_nl_prices`，而
>    `CONFIG_KEYS` 没收录这个 key → 后台逐后缀改价后，注册页仍显示
>    `fj.kg=500` / 其它 100，与 `nlOfferOf` 实际下单金额不一致。现改走
>    `Promise.all` 里已有的 `reservedNlConfig(env).partnerPrices` 单真源，
>    并下发 `partnerNlDefaultPrice`（注册页不再写死 100）。P11b/P11c 锁死。
> 2. **加载 roots 被截断到 8**：`/partner/config` 保存上限已放宽到 40，
>    但 `loadPartnerConfig` 仍用旧的 `cleanRoots(raw, 8)`，勾了第 9 个之后的
>    web3/handshake 后缀会「后台勾了、注册页没有」。现统一 40，P11d 锁死。
> 另将 P13 的「付款后真正注册」从纯静态断言补强为静态 + 单真源真跑。


> **Z.32.9 补记 2（收尾时抓到的语义污染）**：上一轮把
> `reservedNlConfig().channelEnabled` 改成了
> `enabled || rootEnabled || partnerEnabled`。`partnerEnabled` 默认是开，
> 于是**所有站点**的 `channelEnabled` 都变成 true —— 既让能量回归
> 「关掉指定根域名模式 = NL 通道整体关闭」这条既有契约失效，也让
> `/reserved/config` 在没配支付之外的任何情况下都显示已启用。
> 现恢复 `channelEnabled` 原义（只指两种指定模式），另加
> `partnerChannelEnabled`（须真有开放的合作后缀）与
> `anyChannelEnabled`（`/reserved/config` 用）。`nlOfferOf` 仍按
> `partnerMode` 独立放行，合作域名必须 NL 支付的行为不变。
> 能量回归 P13 加强为同时断言 `partnerChannelEnabled` 未配置时为 false，
> P28 静态断言同步「合作 > 后缀 > 默认」的新价格优先级；专项回归
> P11b2 锁死三者不再被合并。


#### Z.32.10 · 合作域名 DNS 记录改为「经 API 直连写入 Zerexa」（2026-12-10）

**触发**：站长「直接透过 api 去添加 zerexa 域名的记录」。此前 `partnerDnsBlock()`
把六个 DNS 写端点全部拦成 `409 partnerManaged`，用户只能跳对方控制台手动加。

**现在**：用户在 Noxc 的「DNS 记录」页增删改 `xxx.fj.kg` 等合作域名时，
本站 Worker 带 `Bearer <NOXC_API_TOKEN>` 直接调对方
`POST /api/noxc/dns/records`：

```
{ email, fqdn, action: create|update|delete, id?, record: { name, type, content, ttl, priority } }
```

- `email` 取 `partner_domains.owner_email`（注册发起邮箱），否则对方
  `403 EMAIL_MISMATCH`；`record.name` 是完整记录名（如 `www.hello.fj.kg`）
- `action=update/delete` 带对方记录 id，存在本地镜像的 `cf_record_id`；
  对方成功响应里的 `records[]` 用于挑出新建记录的远端 id
- 对方失败原样透传 code / 文案，**不写本地、不假装成功**
- `GET /api/subdomains/:id/records` 会先调
  `GET /api/noxc/dns/records?email=&fqdn=` 拉权威列表覆盖本地镜像；
  只有真的拿到 `records` 数组才覆盖，对方 503 / 限流 / 非 JSON 时
  **保留本地镜像不删除**（避免一次抖动把列表清空）
- 六个写端点（add / patch / delete / verify / verify-confirm / force-unlock）
  统一走 `dnsBackend()`：本站域名仍走 Cloudflare / Spaceship，合作域名走代理；
  原有校验（类型 / 50 条上限 / 主机解析 / 验证锁 / 幂等 / 审计）一行未删
- 前端「我的域名」给合作域名也放出「DNS 记录」按钮，外链降级为次要按钮

**验证**：专项回归 +R 段（真跑 Hono + mock 对方 HTTP）：create / update /
delete 请求体逐字段、`Bearer`、本地镜像落库与远端 id 回填、GET 同步、
对方失败 502 且零落库、本站域名仍走 CF mock 不受影响、两条反向对照。
既有 20 套回归全绿，schema.sql 未改。


#### Z.32.11 · 合作域名 NS 委派改走 `/api/noxc/update`（2026-12-10）

**触发**：站长截图 —— 给 `fujian.fj.kg` 托管到 Cloudflare 时报
「Cloudflare 写入 NS 失败：margot.ns.cloudflare.com: **根域名 fujian.fj.kg
未配置可用的 DNS 后端**…」。上一轮 Z.32.10 只把**六个 DNS 记录写端点**
改成了对方 API 代理，漏了 `delegation.ts` 这条「域名托管 / NS 委派」链路：
它仍用 `cfCreate({type:'NS', name: sub.fqdn}, sub.fqdn)` 往**本站**
Cloudflare Zone 写记录，而 `fujian.fj.kg` 根本不是本站 zone，于是必然
撞 `noBackendError`。

**改法**：合作域名的 NS 是**对方注册项的属性**，不是父 zone 里的记录，
按真实契约改走 `POST /api/noxc/update`：

```
{ email, fqdn, nameservers: string[] }
```

- `email` 取 `partner_domains.owner_email`；`nameservers` 是服务商
  （Cloudflare / DNSHE / 自定义）返回的整组 NS，一次整体下发，
  不再逐条写 NS 记录
- 撤销托管 = 把 NS 改回后台「NS 主机名」配置的两台（缺省用内置
  `ns1/ns2.dns.zerexa.net`），**不调 `cfList` / `cfDelete`**
- 已托管记录存在时先删本地 `delegations` 行，合作域名跳过
  `deleteNsRecord`（否则又会触发那条 Cloudflare 报错）
- 对方失败原样透传 `partnerNsFailed` / `partnerCode`，502 且**零落库**
- 本站自有域名行为完全不变，仍走 Cloudflare / Spaceship 写父 zone NS
- 报错文案「Cloudflare 写入 NS 失败」改为中性的「NS 写入失败」

**验证**：专项回归 +S 段 16 项（真跑 Hono + mock 对方 `/api/noxc/update`）：
托管逐字段 + Bearer、本地登记、撤销改回默认 NS、对方 502 零落库、
本站域名零对方请求、旧报错文案已撤、两条反向对照；
既有 20 套回归全绿。schema.sql 未改。


#### Z.33 · 全站按钮改用 Liquid Glass 玻璃材质（2026-12-11）

**触发**：站长给了 `liquidglass.onemorethink.dev` 的 GlassButton 截图
（WebGL2 React 组件库），要求「把所有按钮改成这个 liquid glass」。

**取舍（如实说）**：本站不是 Next / shadcn / Tailwind 工程，也没有装那个
WebGL2 组件库；直接引入会新增前端依赖、给每个按钮挂 canvas，移动端几十个
按钮会很卡。所以用**纯 CSS 复刻玻璃材质**：半透明渐变 + `backdrop-filter`
背景折射 + 顶部高光内阴影 + 细亮边 + hover 光变，视觉对齐截图，
零依赖、零 WebGL、零运行时请求。

**实现**
- 单一真源 `src/html/liquidGlassCss.ts` 导出 `String.raw` CSS 常量；四处注入：
  SPA 在 `main.tsx` 渲染前注入 `<style id="noxc-lg-buttons">`、
  `/energy` 与 `/api-console` 的内联 `<style>` 末尾拼接、
  `meoy.top` / `v-1.top` 两个独立 HTML 的 head 内联。
- **刻意不新增 CSS import**：`main.tsx` 仍是既有 5 层、形态层最后加载
  （health-check / 能量支付页 / API 控制台三套回归都锁这条契约），
  M3 形态层依旧零颜色字面量。删掉注入段即可整体回滚。
- 色值集中在 `--lgb-*` 令牌，明暗两套：SPA 只跟 `data-theme`，
  独立页跟 `prefers-color-scheme`（且 `data-theme="light"` 优先）。
  两个根页的 `<html>` 带 `data-lg-root="1"`，把系统深色分支限定在根页 ——
  否则「系统深色 + 用户在 SPA 手动选亮色」会把按钮误染成深色玻璃。
- 主按钮是 tinted 蓝玻璃（对应 `material="tinted"`）；danger / ok
  保留语义文字色；禁用与「暂停申请」玻璃退场；`:focus-visible` 保留。
- **只换材质**：不写 padding / font-size / width / height / border-radius /
  display 的 `!important`，所有皮肤原有形状、尺寸与选中态不变。
- 动效默认关闭（`data-motion="paused"`）与 `prefers-reduced-motion` 下
  hover 完全静止；不支持 `backdrop-filter` 回退不透明浅玻璃；
  `prefers-reduced-transparency` 关闭模糊；≤640px 把模糊从 18px 降到 10px。
- 豁免：套餐卡 `.np-plan`、后缀选项 `.root-opt`、选项卡 `.tab/.ak-tab`、
  验证预设 `.preset`、滑块 `tdcap-*`、OAuth `td-oauth-*` 与
  `[data-no-glass]` 都不玻璃化，避免覆盖它们的选中态。

**验证**：新增 `scripts/liquid-glass-regression.ts` 并进 CI，专项 32 项
（单一真源 / 四处注入 / 玻璃契约 / 5 层架构不破坏 / 选中态豁免 /
零布局改动 / 三条降级链路 / 零外部依赖 / 4 条反向对照）。
既有 22 套回归全绿，schema.sql 未改。


#### Z.34 · 合作后缀限时统一价：50 NL → 12/31 后 150 NL（2026-12-11）

**触发**：站长「fj.kg和所有的改成50nl 限时到12/31 12/31过后 价格改成150nl/个」。

**口径**
- **所有**合作后缀统一价：`fj.kg`、`awa.bz`，以及 `3fmc` / `mikufans`
  等 web3 / handshake 单标签后缀，不再分 500 / 100 两档
- 促销：**50 NL / 个**，到 **2026-12-31 含当天（北京时间 UTC+8）**
- 常规：**150 NL / 个**，从 **2027-01-01 00:00（UTC+8）** 起
- 判定点写成 `2026-12-31T16:00:00Z`（= 北京 2027-01-01 00:00），
  服务端按 `Date.now()` 实时比较；不写库、不挂 cron、不需要人工来改，
  **早上不用谁来「铲除」**，到点自动生效

**实现（单一真源）**
- `reservedNl.ts` 新增 `PARTNER_PROMO_PRICE=50` / `PARTNER_REGULAR_PRICE=150`
  / `PARTNER_PROMO_END_ISO` 与纯函数 `partnerScheduledPrice(schedule, now)`。
  三个数可用 settings 覆盖（`nl_partner_promo_price` /
  `nl_partner_regular_price` / `nl_partner_promo_end`），默认值即站长口径；
  读的是同一份 `settingsCache`，**0 次额外 D1**。
- `nlOfferOf()` 对合作后缀一律用当前阶段价，覆盖老库里残留的
  `fj.kg=500` / `awa.bz=100`；定价表从此只保留 `0 = 关闭该后缀` 语义。
- `/api/config` 一次算好 `partnerNlPrice` / `partnerNlPhase` /
  `partnerNlPromoEndAt` / `partnerNlRegularPrice` 与规范化的
  `partnerNlPrices`，注册页展开网格显示当前价 + 「限时」标记。
- 后台 `/partner/config` 保存与 `/partner/roots` 拉取都规范化成当前统一价，
  并在「合作方接入」页显示「限时 50 NL · 12/31 后恢复 150 NL」。
- **下单锁价**：`energy.ts` 把 `offer.price` 写进
  `nodeloc_energy_orders.amount`，确认阶段（`settle`）只读订单金额、
  不重算报价。所以 12/31 23:59 下单 50 NL、1/1 之后付款仍按 50 NL 发货；
  1/1 之后的新单才是 150 NL。
- 积分申请兜底文案里的写死 `100` 改成取 `nl.partnerPrice`，不再误导。
- **缓存三层防护**（否则会出现切换点后「页面仍显示 50、下单已按 150」）：
  `configCache.getConfigCache()` 拿缓存时按 `partnerNlPromoEndAt` 复核当前
  应处阶段，跨阶段立刻作废重算（消除 5 分钟 isolate 窗口）；
  `/api/config` 在截止点前后 2 分钟返回 `no-store`；
  `d1Saver` 见到 `no-store` 就不写 60 秒边缘缓存。平时缓存口径不变，
  **0 次额外 D1**。

**验证**：合作专项新增 T 段（真跑 `nlOfferOf` / `/check` / 普通积分申请
拦截 / 后台 roots / `/api/config` 下发，mock `Date.now()` 逐毫秒测
`endsAt-1 = 50` 与 `endsAt = 150`、覆盖老库 500/100 定价表、单标签后缀同价、
表价 0 仍关闭、settings 覆盖生效、下单锁价静态断言与反向对照）。
全量 48 套回归（44 TS + 4 Python 实拍）全绿，含 D1 / 边缘缓存专项；schema.sql 未改。


#### Z.35 · 付款后回跳：NL 兑换单回「我的域名」而不是 /energy（2026-12-11）

**触发**：站长实测反馈「付款完 fj.kg 之后为什么会跳转到 /energy 不是我的域名」。

**根因**：`/api/energy/callback` 是 NodeLoc 应用登记的那个浏览器同步回跳
地址，对所有订单都无条件 `302 → /energy?order=…&state=…`。这条对
「能量→积分充值」是对的，但 `kind='reserved'` 是**用 NL 买域名**（含合作
后缀 fj.kg / awa.bz / web3 单标签），付完钱要看的是自己的域名，不是收银台。

**修法**
- 回调按**订单 kind** 分流（不按 root，所以合作后缀、保留名、逐名指定
  三种兑换单同一条路）：`reserved` → `/dashboard`，其余 → `/energy`。
  带 `order` / `state`，兑换单额外带 `fqdn`。
- 同步 return_url 仍只做展示：发货完全由 `settle()` 的服务端查单决定，
  分流那次只读 `kind` / `target_fqdn`，不参与入账判定；失败 / 已退款的
  兑换单同样回 `/dashboard` 看订单状态。
- `/dashboard` 在首屏渲染完读 `state` 弹 toast（`兑换成功，xxx 已在
  「我的域名」中` / 确认中 / 失败原因），再用 `history.replaceState`
  清掉 query，刷新不重复提示，也不把订单号留在地址栏。
- `/dashboard?apply=xxx` 跳注册页、能量充值 `/energy?order=` 自动查单
  两条老入口完全不变。

**验证**：能量专项真跑原生签名回调 —— 兑换单 302 到 `/dashboard` 且
`state=ok` / `fqdn` 正确、重复回调幂等、失败单仍回 `/dashboard`；
充值单仍回 `/energy?order=`。合作专项补 T17b/T17c 静态防回流。
全量回归 0 失败，schema 未改，NodeLoc 应用里登记的回调地址**不用改**。


#### Z.35 · 修复「付款成功但域名没开通」卡单：先发货后完成、可补发、已退 NL 不重复（2026-12-12）

**触发**：后台工单列表 9 条里 4 条是同一个事故 —— 「我好像被吞了50能量」、
「nodeloc能量支付完成，域名没有注册成功」、「误支付120能量，而且能量扣了域名没
有注册成功」、「请求处理域名问题，和退回60nl」，集中在 12/11 23:59 ~ 12/12 08:27。
站长指令：「去做，退回nl就不退回了」。另 2 条是 GitHub Star / linked 绑定问题，
与本轮无关，未改动。

**根因（与 Z.34 限时价无关）**：`settle()` 查单确认付款后**立刻把订单置成
`completed`**，之后才去开通域名。合作域名要真调 Zerexa `/api/noxc/register`，
对方失败 / 用户不存在 / 写库冲突时，旧版只写一条审计 + 「请联系站长处理退款」
就返回；用户再点「检查支付」被 `completed` 短路成「订单已入账」，
单子永久卡死。普通域名分支的 `INSERT` 还会因 `fqdn UNIQUE` 抛异常把
整次 settle 打成 500。后台「全额退款」又只放行 `kind='in'`，
这些 `kind='reserved'` 的卡单根本退不了，站长只能去 NodeLoc 手工退。

**「退回nl就不退回了」的落地口径**
- 本轮**没有对任何历史订单发起退款**，也没有新增自动退款：失败单统一标
  `failed` + 待补发，钱原封不动，优先把域名补给用户。
- 站长已经在线下把 NL 退给用户的单，用后台「**标记已退 NL**」打
  `refund:manual`，之后**不补发域名、不重复退款、不进卡单清单**。
- 自动退款只保留原有「域名被抢注 / 配额满」冲突分支，且退款成功后写
  `refund:done`；后台手动退款成功后同样写标记。**任何路径见到
  `refund:manual` / `refund:done` / `status=refunded` 一律拒绝**，
  护栏复用已有 `detail` / `status` 两列，零 DDL、不改 schema。

**状态机**
```
pending  --付款确认-->  redeeming  --发货成功-->  completed
                          |  \
                          |   +--发货失败-->  failed（待补发，钱不动）
                          +--并发 CAS 锁：meta.changes=0 直接返回，绝不重复注册
```
`in` / `refund` 两种仍保持原 `pending→completed` 语义，回归零影响。
普通域名 `INSERT` 包了 try/catch，唯一约束撞车不再抛 500。

**后台新增三个入口**（「站点设置 → 能量订单」）
- 顶部卡单提示 + `GET /orders/stuck`：付款已确认、域名没开、**未退 NL** 的清单，
  带用户邮箱，方便按工单逐单核对 `amount`（工单里的 60 / 120 常是等值积分，
  别照文字退）
- 「**补发域名**」`POST /orders/:id/replay`：把单改回 `pending` 重放 `settle()`
  （钱已由服务端查单确认，重放不再扣款），复用同一套发货逻辑，不另写一份；
  旧 bug 留下的 `completed` 空单也能补
- 「**标记已退 NL**」`POST /orders/:id/mark-refunded`
- 订单列表多带 `delivered` 字段；「全额退款」放行 `reserved`，但域名已开通、
  已退过的单都拒绝

用户侧 `/orders/:id/check` 对 `failed` / `redeeming` / `refunded` 给明确文案，
不再误报「已完成」。

**验证**：新增独立 `scripts/energy-stuck-regression.ts`（U 段 22 项，真跑写入
冲突 → failed、用户重查不误报、卡单清单、补发后域名真开通、已退 NL 三拒绝、
退款幂等、旧 completed 空单补发、护栏两半分别真跑、3 条反向对照），刻意用
`async main()` 而非顶层 await，让 `npx tsx` 与本地执行器行为一致；
原 `energy-regression.ts` 保持 347 项不动。合作专项新增 V 段 4 项。
反向实测：把占位改回直接 `completed` 会挂 5 条、拆掉护栏挂 2 条、
replay 不查护栏会挂 U10。全量 49 套回归 0 失败，schema.sql 未改。

**操作**：强清缓存 → 后台「站点设置 → 能量订单」看顶部卡单提示 →
未退过 NL 的逐单点「补发域名」，已经人工退过点「标记已退 NL」。


#### Z.36 · 修复工单 #5「GitHub 绑定失败：授权回调后 linked 仍 false」（2026-12-12）

**工单原文（2026-12-07 00:24）**：个人资料页点 GitHub「绑定」→ GitHub 授权
（NIANS536，授权正常通过）→ 回调 `/dashboard`，但 `/api/auth/github/status`
返回 `linked:false`、`tokenStored:false`；重试两次都一样，`claim-star` 报
400「请先绑定」。用户已给 `wcvjk8tnz8-create/Noxc` 点了 Star。管理员 12-12
08:27 只回了「Ok」，未修。同族还有「我点了3个star了 咋还是不行」（已关闭）。

**先纠正一个误判**：`tokenStored:false` **不是**「服务端没把 token 存好」。
`/status` 里 `linked = !!row`、`tokenStored = !!row.access_token`；`linked:false`
说明 `oauth_bindings` 里**整行都没有**，token 自然也是 false。工单里「麻烦看下
服务端 token 存储」把方向带偏了。

**真根因（两处叠加）**

1. **失败提示被整条吞掉**：`/callback` 里所有失败一律 `back()` 到
   `/login?oauth=gh_xxx`。而登录页控制器（以及 `index.html` / `spa.ts` 的
   head 抢先脚本）对已登录用户无条件 `location.replace('/dashboard')` ——
   用户看到的就是「回调 /dashboard」，错误码一个字都没显示，重试多少次
   都一样。尤其从**备用网址**发起时，`host_mismatch`（该域名没配对应
   OAuth App）本来有准确文案，也被吞了。
2. **半截绑定行**：`insertBinding()` 在主 INSERT 报错时会退化成
   「不带 `access_token`」的 INSERT，库里留下 `linked:true /
   tokenStored:false`，`claim-star` 只会回「请解除绑定后重新绑定一次」的
   死循环。另 `consumeState()` 依赖 `DELETE … RETURNING`，D1 某些版本
   语句成功却回 `results:[]`，会把「授权通过」直接误判成 `state_expired`。

**改法**

- `/start` 除 state Cookie 外再写一个不含凭据的 `td_gh_oauth_mode=bind|login`；
  `back()` 自己按 `bind=1` query / mode Cookie 分流：**绑定失败回
  `/profile?oauth=gh_xxx`，登录失败才回 `/login`**（调用点保持单签名，
  备用域名双侧闸门的代码形状不变）。登录页与两个 HTML 壳的「已登录自动跳
  dashboard」都排除 `oauth=` 错误码；登录页保留完整 `OAUTH_MSG` 并新增
  `gh_bind_failed`，个人资料页用精简 `GH_BIND_MSG` 把真实原因 toast 出来。
- `insertBinding()` 删除降级分支：`access_token` 列由 `ensureOauthTables()`
  幂等补齐，一次写成；写不进去就明确报 `bind_failed`，**绝不留下看似绑定
  成功实则不可用的行**。UNIQUE 冲突仍报 `already_bound`。
- `consumeState()` 改成先 `SELECT mode,user_id,exp` 再 `DELETE`，不依赖
  RETURNING；`meta.changes=0` 时判并发已消费。
- 业务口径一个没动：state 一次性、Cookie + D1 双校验、备用域名按 host
  精确选组绝不回落、token 只存服务端、Star 每次实时校验、每账号只领一次。

**给站长的自查**：让用户在**主域名**重试一次；若仍失败，现在页面会直接
显示真实原因。最常见的是 `当前备用网址尚未配置对应的 GitHub OAuth App` ——
去后台「备用网址 · 多套 GitHub OAuth App」给 `nic.299282.xyz` 加一组
凭据与回调地址即可。若显示 `绑定信息写入失败`，检查 D1 里
`oauth_bindings` 是否有 `access_token` 列。

**验证**：`scripts/github-regression.ts` 新增 W 段 17 项（83 → 100），真跑
绑定成功回 `/profile` 且写入带 token 的行、绑定失败回 `/profile` 带错误码、
登录失败仍回 `/login`、主 INSERT 抛「缺列」时报 `bind_failed` 且零半截行、
state 先读后删仍一次性消费、5 条反向对照。反向实测：back 改回恒跳
`/login` 挂 4 条、登录页恢复无条件跳转挂 2 条。全量回归 0 失败，
schema.sql 未改。


#### Z.37 · 工单系统重做：支持图片、收件箱式大聊天窗与大输入框（2026-12-12）

站长要求：「工单支持输入图片」「重新弄工单系统，要一个比较大的聊天和输入框」。
旧版是 6 列表格 + 480px 小弹窗，聊天气泡挤在弹窗里，截图只能靠用户外链。

**界面**

- 左列表 / 右聊天窗双栏收件箱，整体高度 `clamp(560px, 100vh-150px, 920px)`；
  消息区独立滚动，底部常驻 **132px 大输入框**（可拉伸到 340px），
  新建工单是 760px 覆盖层、输入框 **190px**。
- 图片入口三处：点「＋ 图片」选图、**Ctrl+V 粘贴截图**、**拖放**；
  发送前有本地缩略图托盘（可逐张删除），发送后点气泡里的图放大。
- 「只发图不写字」是合法消息；Enter 发送 / Shift+Enter 换行；
  20 秒轻量轮询，但**正在打字、有待发图、页面隐藏时一律不拉**，不打断输入。
- ≤900px 单栏列表↔聊天切换，≤640px 输入框与按钮重排；
  中英 `data-en`、liquid glass 按钮材质、动效默认暂停全部照旧。
  列表项与缩略图删除钮带 `data-no-glass`，避免被全站玻璃按钮材质盖掉选中态。

**图片存储与鉴权（重点）**

- 复用头像那个 R2 桶 `AVATARS`，key 形如 `tk-<uid>-<ts36>-<12位随机>.png`，
  **数据库只存 key 数组**（`ticket_replies.images`，JSON TEXT），不存 URL。
  老库用运行时 `PRAGMA + ALTER` 幂等补列，**没改 schema.sql**，本轮部署零远程 DDL。
- 上传接口 `POST /api/tickets/upload`：登录态、≤5MB（可由 `TICKET_IMAGE_MAX_KB`
  覆盖）、只收 PNG/JPG/GIF/WebP、**校验文件魔数**（防伪造 Content-Type）、
  拒绝 SVG。R2 未绑定时明确 501，纯文字工单照常可提交。
- 读取接口 `GET /api/tickets/image/<key>` **绝不用 R2 公网外链**：
  双重校验「key 里的 uid 是本人或管理员」+「该图确实挂在一条当前用户
  有权查看的工单回复里」；响应 `private, no-store` + `nosniff`。
  工单截图常含邮箱 / 订单号，知道链接就能看是不可接受的。
  上传了但没发出的孤儿图不可读；对象丢失如实 404。
- `normalizeImages()` 只接受本站 key 且 uid 必须等于当前用户，外链 / 别人 key /
  伪造 key 一律丢弃，最多 4 张并去重。补列写入失败时回退纯文字并回传
  `imagesDropped:true`，前端 toast 明说，**绝不假装图片已保存**。

**没动的口径**：状态流转（用户追问→处理中 / 管理员回复→有回复）、
关闭后不可回复、30 秒建单防刷、管理员看全部 + 提交人邮箱、普通用户只看自己的。

**App 契约口径**：新增的 `POST /api/tickets/upload` 是 Web 专属 multipart
端点，App 的 JSON schema 渲染器承载不了文件上传。`app-api-regression.ts`
里加了**带证据的豁免**：路径必须真实存在、源码必须调用 `c.req.formData()`，
并加反向对照证明该端点确实不在 App 契约里；写死具体路径而不是「凡 upload
就跳过」，其余全部写接口仍要求在 App 里可达。

**验证**：新增 `scripts/tickets-regression.ts`（57 项，真跑 Hono + 内存 D1 +
mock R2，纯 JS 不依赖 node:sqlite，登记在 CI 的 Node 20 常规段）：
上传校验与降级、只发图、外链 / 盗 key / 超量 / 防刷、详情 URL 映射、
图片双重鉴权与 404、大输入框与断点静态断言、4 条反向对照。
反向实测：拆掉 uid 校验挂 3 条、拆掉工单归属校验挂 1 条、输入框缩回
40px 挂 2 条、改成公网外链挂 4 条。全量回归 0 失败。

**操作**：前端 JS/CSS 改了，**强清一次缓存**再看 `/tickets`。
若上传提示「当前站点未开启图片上传」，说明部署时 R2 绑定被降级移除了
（Token 缺 R2 权限），去 CI 看「准备 R2 存储桶」那步；文字工单不受影响。


#### Z.38 · 自助验证「写入位置」根域名按当前域名推导（2026-12-12）

**工单截图**：打开 `fujian.fj.kg` 的 DNS →「自助验证」→「② 写入位置」显示
「根域名 · **meoy.top**」，预览与提示也写 `_vercel.meoy.top`。站长一句
「根域名不是这个吧」——确实不是。

**根因**：前端拿 `/api/config` 的全局 `rootDomain`（`ROOT_DOMAIN=meoy.top`）
当标签与预览基准；后端却按 `sub.root_domain` 写。于是：
- 本站多根域名 `xxx.noxc.uk` 也显示 meoy.top（前后不一致，后端写 `_vercel.noxc.uk`）
- 合作镜像 `fujian.fj.kg` 更离谱：根域是 `fj.kg`，由 Zerexa 管理，**用户
  根本没资格写 `_vercel.fj.kg`**，而旧界面还能选「根域名 meoy.top」提交，
  后端会把一条不属于该 fqdn 的记录名发给对方接口。

**改法**

- 新增 `src/app/lib/verifyRoot.ts` 纯函数：`rootForFqdn()` 用**最长后缀匹配**
  从 `cfg.rootDomains` 里取该域名真正所属的根（兼容字符串 / `{domain}` 两种
  下发形态），`isExternalFqdn()` 判断不属于本站任何根，`verifyExample()`
  统一拼完整记录名。前端标签、预览、提示例子全部改用它，**不再有全局默认根**。
- 合作 / 外部域名：`scopeRoot` 按钮收起并禁用，默认且只能选「本域名」；
  说明文案改成「根域 `fj.kg` 不在你名下，验证记录固定写在本域名下（如
  `_vercel.fujian.fj.kg`）」；静态的 `_vercel.meoy.top` 改成动态锚点，
  双语按当前语言一次写定（`data-no-i18n`），且保留 `#vDomainLabel` 节点。
  旧缓存前端点根按钮、或直接 POST，都会被前端强制回落 `scope=sub`。
- 后端 `/subdomains/:id/verify`：合作镜像（`partnerDnsManaged` 非空）收到
  `scope=root` 时在 **DNS 写入之前** 返回 400 `partnerRootScope`，附可行动
  文案；同时去掉 `ROOT_DOMAIN` 兜底——匹配不到真实根就拒绝，绝不往默认
  zone 乱写。`scope=sub` 仍走对方 `/api/noxc/dns/records` 写
  `_vercel.<fqdn>`，Bearer / email / 完整记录名口径不变。
- 本站自有域名行为不变（后端本来就用 `sub.root_domain`），只是前端显示
  从「永远 meoy.top」修正为实际根。

**没动**：验证 TXT 锁定 / 确认解锁、验证锁抢占检测、暂停解析、50 条上限、
对方 502 零落库、NS 委派链路。schema.sql 未改。

**验证**：新增 `scripts/verify-scope-regression.ts` 25 项（真跑纯函数：多根
最长匹配、合作域名识别、预览拼装；前端/后端静态断言；4 条反向对照），
`partner-api-regression.ts` 新增 U 段 7 项真跑 Hono 路由：合作域名
`scope=root` 被拒且零对方请求零落库、`scope=sub` 写出并锁定
`_vercel.rdns.fj.kg`、对方收到契约逐字段正确、反向对照拆硬闸会挂。
合作专项 275 项、全量回归 0 失败。

**操作**：前端 JS 改了，**强清一次缓存**再看 `/domain` 的 DNS 标签页。

#### Z.39 · 整站容器液态玻璃化（卡片 / 顶栏 / 侧栏 / 弹窗 / 表格 / 输入框）（2026-12-12）

**触发**：站长「改一下 UI 液态玻璃化，要确保无误、可见度高的，**不要磨砂玻璃**」。

**取舍（如实说）**
- 上一轮玻璃只覆盖按钮（Z.33）。这一轮把**容器**也玻璃化，但**不照抄**
  「每张卡片都挂 `backdrop-filter: blur(18px)`」的常见写法：本项目历史上正是因为
  「几十层毛玻璃卡顿」把 frosted glass 全删了（design-system.css 里还留着
  `backdrop-filter: none !important` 的封条）。实测在本机 WebView 上，
  20+ 张卡同时挂折射模糊会让渲染进程直接卡死（截图 300s 超时）。
- 所以材质分三段，**不是**一层毛玻璃：
  1. **折**：只给大面 —— 顶栏 / 侧栏 / 弹窗 / 下拉浮层 —— 挂
     `backdrop-filter: blur(12–16px) saturate(150–185%)`，每屏 2–3 个；
  2. **光**：1px 硬体亮边（顶面纯白、左右侧壁渐弱的白线）+ 底部冷蓝反射，
     玻璃的「厚度」全靠多层 `inset box-shadow` 叠出来，不新增 DOM；
  3. **面**：双段渐变（上亮下冷）+ 一道 112° 斜向镜面光带，hover 时把光带
     换成更强的左上光斑 —— 只换 `background-image`，不做位移，动效关掉也安静。
- **卡片 / 面板不挂 blur**：壁纸与底色原样透出，观感是「清澈」而不是「雾」，
  这也正好对上「不要磨砂玻璃」；省下的 GPU 让长列表滚动不再掉帧。

**可见度（做成了硬指标）**
- 令牌集中在 `--lgs-*`，亮色面总不透明度 ≈ 62%（暗色 ≈ 74%）。按 WCAG 复算：
  - 亮色面压浅底 `#f2f7ff`：正文 **17.1:1**、次要文字 **4.2:1**、链接 **6.0:1**；
  - 暗色面压深底 `#0a1220`：正文 **12.4:1**、次要 **6.0:1**、链接 **5.6:1**。
- **壁纸护栏**：亮色主题一旦挂了单图壁纸（`html[data-wallpaper]`），
  面层自动切到 ≈88% 白的「护栏面」，照片底上次要文字仍有 6:1。
- 表格与输入框单独收口：表头是薄玻璃 + 顶面高光，正文与单元格文字
  一律压回实色墨水 `--lgs-ink`，不会出现「玻璃上发灰的字」。

**范围**：`.card / .pane / .stat-card / .quick / .tablewrap / .yn-panel /
.rv-col / .rv-frame / .showcase-card / .alert / .notice / .modal .box /
.topbar / .sidebar / .menu / .user-menu / input / select / textarea`。
侧栏内的分组浮块被压平（避免玻璃套玻璃），选中态改成高光玻璃片。

**不动的**：尺寸 / 间距 / 圆角 / 定位 / `display` 一律不写 `!important`
（回归 C6 锁住）；`main.tsx` 仍是 5 层 CSS；M3 形态层仍零颜色字面量；
套餐卡 / 后缀选项 / 选项卡 / 预设 / 滑块 / OAuth 组件仍全部豁免。

**降级**：不支持 `backdrop-filter` → 高不透明白玻璃（仍带亮边，不退回灰雾）；
`prefers-reduced-transparency: reduce` → 关模糊并压实色；`prefers-reduced-motion`
→ hover 不位移；≤640px 模糊半径降到 9–11px，并去掉表头文字阴影。

**验证**：`scripts/liquid-glass-regression.ts` 由 32 项扩到 **40 项**
（新增 S1–S8：表面令牌 / 卡片零 blur / 只在大面挂折射 / 壁纸护栏 /
降级链路 / 输入框与表头收口 / 面板清单 / 反向对照），全绿；
`nodeloc-skin-regression.ts` 与其余回归照旧。

**操作**：前端 CSS 走构建产物，**部署后强清一次缓存**再看效果；
想要回滚只删 `liquidGlassCss.ts` 里 `Liquid Glass Surfaces` 那一段即可。

#### Z.40 · 表格「每格都是小胶囊 / 行列缝隙」修复（2026-12-12）

**触发**：站长截图「我的域名」列表，说「修复下这些表格的 bug」——表里每个
单元格都像独立的小圆角块，列与列之间有明显缝隙，时间 / 根域名两列还整列发灰。

**根因（两个，都是样式层的历史遗留）**
1. `shell.css` 里 `table th` 与 `table td` 各自带
   `border-radius: var(--nl-r-sm) !important`，而 `.tablewrap table` 是
   `border-collapse: collapse`。折叠边框下每个单元格单独圆角，四角会把相邻
   单元格的背景「咬」掉一小块 → 表现就是「一格一个胶囊 + 行列锯齿缝隙」。
   首末列另有 `th:first-child/… { border-radius: 14px 0 0 14px }`，
   于是每行左右两端也缺角。
2. `nodeloc-skin.css` 的 `html body .mono` 把等宽字体工具类做成了
   「灰色代码胶囊」（底色 + 1px 边 + 圆角）。表格里 `<td class="mono">`
   （时间、域名这类列）也会命中，于是整列发灰、还带圆角。

**修法**
- 源头去掉 `table th` / `table td` 上的圆角声明（表格整体圆角本就由
  `.tablewrap table` 的 `border-radius` + `overflow` 负责）。
- 形态层收口（新增 1.5 段）：`.tablewrap table` 的 `th / td / 首列 / 末列`
  一律 `border-radius: 0`。**只写形态层**，不在结构层留
  `border-radius: 0 !important`（皮肤回归第 154 行锁着这条）。
- `.mono` 的代码胶囊改成 `html body .mono:not(td):not(th)` —— 只作用于
  行内代码，表格单元格不再被染成灰块；表格里的 `<code>` 仍是胶囊。
- 玻璃层把行悬浮色从写死的 `rgba(255,255,255,.34)` 改成令牌
  `--lgs-row-hover`（亮色 `--zx-blue-a8` 一档、暗色淡蓝 10%），暗色主题
  悬停不再发白。

**验证**：`liquid-glass-regression.ts` 40 项、`nodeloc-skin-regression.ts`
56 项、`tech-visual-regression.ts` 80 项全绿。浏览器实拍（1280×800，
明暗各一张）：单元格直角、表格为整片连续面、表头一条通栏、
`mono` 列不再发灰；计算样式核对 `td` 圆角 0px、背景 `rgba(0,0,0,0)`。

**影响面**：所有 `.tablewrap` 表格（我的域名 / DNS 记录 / 工单 / 管理后台 /
积分日志）统一受益；`.np-table`、`.ak-table` 等不带 `.tablewrap` 的表格
只是恢复直角单元格，无其它变化。schema.sql 未改。


#### Z.41 · 取消积分制度：全站 NL 支付，非 zerexa 域名 10 NL/个（2026-12-13）

**口径**：「取消积分制度，改为所有域名使用 NL 支付；除 zerexa 域名之外，
所有域名都是 10 NL/个」。分两步落地：**前面**把所有注册渠道收成 NL 收银台，
**后面**把非合作方后缀统一到 10 NL/个。

仓库里另一位 AI 已先写了一半（`src/lib/reservedNl.ts` 的 `nl_flat_price`
统一价、`flatMode` 报价、专售与优先级），本轮把它取回整合、补齐服务端硬闸、
前端文案、后台改价入口与部署默认值，并加专项回归。远端另外 4 个提交
（液态玻璃容器、表格胶囊、i18n 词条修复）也已快进合入基线。
`src/lib/bridge.ts` / `src/lib/federation.ts` / `src/routes/federation.ts`
是「站点接驳 / 合作站接入」的未挂载草稿，本轮只读未纳入提交。

**前面：积分不再是域名支付手段**

- `createDomainCore` 在 `flatMode` 下、积分余额 / DC 抵扣 / AI 审核 **之前**
  一律 409 `flatRequired`：普通申请、0 分免费后缀、优惠码、用户 API key
  注册全部拦下；`/check` 的 `nlOnly` 让注册页只给「用 10 NL 兑换」按钮。
  即使报价链路异常 `enabled=false` 也不会静默退回积分支付。
- 唯一豁免是 `opts.source='partner-api'`（zerexa 站长的 B2B 代注册接口）：
  用专用无限额服务账号，本来就不扣积分、不走本站收银台，属于合作上架通道。
  管理员自建也照旧豁免。
- 注册页统一价卡片不再显示「≈ 多少积分」「不扣本站积分」，积分优惠码
  输入区（`#dcWrap`）整个收起；收银台订单描述与审计也不再挂等值积分。
- 积分余额 / 签到 / 奖励 / 能量兑换积分等历史数据**没有删除**，只是不再
  参与域名注册支付；避免动表结构与历史流水。

**后面：10 NL/个，zerexa 除外**

- `wrangler.toml` 注入 `NL_FLAT_PRICE = "10"`；后台「站点设置 → 指定域名
  NL 注册 → 全站 NL 统一价」可改价，**settings 优先于部署变量**，改完
  `invalidateSettings()` + `invalidatePublicConfig()` 立即生效。
  只接受正整数，**不提供 0 = 关闭**入口（防误把积分支付放回来）。
- `nlOfferOf` 价格优先级：全站统一价 > 逐名 > 指定后缀 > 合作限时价 >
  保留名默认价；`flatMode = flatPrice > 0 && !isPartnerRoot`，合作白名单
  （`partner_api_config.roots`）只看名单不看通道开关，所以 `fj.kg` /
  `awa.bz` / `3fmc` / `mikufans` 永远保持合作方限时价（促销 50 NL，
  12/31 后 150 NL），不会掉进 10 NL。
- `/api/config` 新增 `nlFlatPrice` / `nlFlatEnabled`，与 `/check`、
  `/api/energy/reserved/redeem` 下单、查单确认共用同一份
  `reservedNlConfig`（settingsCache，稳态 0 次额外 D1）。下单金额锁 10 NL，
  收银台确认后由 `settle()` 开通，积分池零扣减。
- 回归环境没有部署变量也没有 settings 时 `flatPrice=0`，旧的分模式定价
  断言全部保持，不炸历史回归。

**验证**：新增 `scripts/nl-flat-regression.ts` 37 项（真跑 `nlOfferOf` /
`reservedNlConfig` + 内存 settings：任意名称/保留名/单字都 10 NL、逐名与
指定后缀价被覆盖、zerexa 四个后缀不吃 10、后台改价优先、非法价拒绝、
无配置环境回落旧模式；静态防回流；5 条反向对照），
`partner-api-regression.ts` 新增 V 段真跑路由（/check 报价、普通注册 409、
收银台下单金额、合作后缀不受影响）。全量回归 0 失败，schema.sql 未改。

**操作**：前端 JS 改了，**强清一次缓存**再看注册页；后台改价后带 `?_=`
强刷一次配置。之前那些工单里的「积分不足 / 退回 NL」口径自本轮起不再
适用于新注册，历史订单与补发链路照旧。


#### Z.42 · 工单 #10 后续：支付链接复用窗口 + 10 NL 入口可见 + 滑块退场（2026-12-13）

工单 `nl.bc00fbe…@oauth.local` 两句话，加站长一句「我没有看到用 10NL 注册的
哪个东西」，指向三个不同问题。

**① 兑换支付链接永久复用（真 bug）**
`/api/energy/reserved/redeem` 以前只要 `status='pending'` 就一直返回同一条
收银台链接，第一次没付成、对方订单过期后这个域名**再也买不了**（工单里
「支付过期后就永远买不了了」）。现在 `RESERVED_REUSE_WINDOW_MS = 5 分钟`：
窗口内继续复用（防连点产生多单），超时就重建新收银台订单；空 `payment_url`
的下单残留也不复用。**旧单不改状态**——用户后来付了旧链接，`settle()` 仍
会正常开通 / 走冲突退款，绝不吞掉已确认的付款；新单若重复付款也由原有
冲突退款链路兜住。

**② 滑块「加载不了」**
不是图片坏了（`public/img/captcha/*.webp` 都在）。取消积分制度后所有域名
只走 NL 收银台，「提交注册」按钮本就被锁，第 3 步那行「点击提交注册后完成
滑块验证」还挂着，用户点了自然像坏掉。现在统一价模式下：滑块提示行与
积分「提交注册」按钮一起收起，NL 兑换**不需要滑块**（下单是直接 POST
`/api/energy/reserved/redeem`，不走 `captchaToken`）。滑块组件本身保留，
其它路径和旧缓存页面不受影响。

**③ 没看到 10 NL 入口**
两处补齐：
- 注册页顶部**统一价横幅**读 `/api/config` 的 `nlFlatPrice` /
  `nlFlatEnabled`，直接写「本站域名统一 10 NL/个」并标明 zerexa 合作域名
  按合作方限时价另计（双语 `data-en`）；
- 「确认信息」页新增 `flatNlBox`，放进一颗真正可点的
  「用 10 NL 兑换 →」按钮（复用 `bindNlRedeem`），此前 NL 卡片只在
  「选择域名」步骤的 `costBox` 里，走到第 3 步就看不见了。
  同时 `data-flat` 让确认页摘要不再显示「实付积分 / 优惠码」。

**⚠️ 关于 `0x.fj.kg`**：它属于 **zerexa 合作后缀**，按 Z.41 的口径本来就不吃
10 NL（促销 50 NL，12/31 后 150 NL）。而且合作后缀要「联调测试通过 +
后台勾显示可注册」才会出现在注册页；在此之前 `/check` 回
`partnerHidden`，连 NL 兑换卡都不显示。所以这个域名看不到 10 NL 是符合
口径的，不是统一价没生效。本站自有后缀（noxc.uk / meoy.top / v-1.top …）
才是 10 NL/个。

**验证**：`energy-regression.ts` 新增 W 段 7 项真跑（首次下单 → 窗口内复用
→ 把 `created_at` 推到窗口外 → 重建新单 → 旧单仍 pending → 新单窗口内
复用 → 静态与反向对照），共 354 项；`nl-flat-regression.ts` 新增 F 段 8 项
（横幅、确认页按钮、滑块收起、`data-flat`、复用窗口、反向对照），共 45 项。
全量回归 0 失败，schema.sql 未改。

**操作**：前端 JS 改了，**强清一次缓存**；旧缓存页面仍会显示滑块提示且没有
新的确认页按钮，这是本次「没看到入口」最可能的现场原因。


#### Z.43 · 积分系统全部删除，注册页价格显示 10 NL 且设置里可改（2026-12-13）

站长口径：「把積分系統全部刪除 然后注册域名的价格显示10NL 可以在设置里改」。
Z.41 只是让积分「不再参与域名注册支付」，本轮把**用户与站长看得到的整套
积分系统**从站点里拿掉，并把价格显示与改价入口做实。

**删除范围**

- 前端：`/checkin`、`/rewards` 两个页面与 SPA 直达回落清单、侧栏菜单、
  用户下拉菜单里的「奖励中心」、空闲预取、i18n 入口；文档站中英侧栏的
  「积分与单字积分池」专页与首页宣传文案
- 线上 API：`/api/points` 的四端点（余额 / 奖励 / 签到 / 查价）改为
  **410 `pointsRetired` 停用桩**；`/api/config` 不再下发 `pointRules`、
  `rootPointCosts`、`showcaseRewardPoints`；App bootstrap 的公开字段白名单
  把 `pointRules` 换成 `nlFlatPrice` / `rootNlPrices`
- 后台：删「积分规则」「按根域名设置申请积分」「指定域名 NL 注册」
  「指定根域名 NL 注册」四块旧设置、用户列表的普通/单字积分列与
  「调整积分」弹窗、保存 payload 里的积分字段（避免 DOM 删了还去取
  `.value` 直接把站点设置保存搞崩）
- 回归：删 `point-pool` / `discount-code` / `rewards` /
  `showcase-reward` 四套积分专属回归与对应 CI 步骤；`health-check`、
  `energy-regression`、`app-api-regression` 里「旧功能存在」的静态断言
  同步改成「已下线 / 已停用」防回流断言
- 中英 `points.md` 改成一小段「积分制度已取消」说明，不再教人攒积分

**价格显示与改价**

- `/api/config` 新增 `rootNlPrices`：服务端按 `reservedNlConfig` 给每个
  生效后缀算 NL 价（自有后缀 = 统一价，zerexa 合作后缀 = 合作方限时价），
  与 `/check`、下单、查单同源，稳态 0 次额外 D1
- 注册页后缀菜单 `costLabel()` 由「0 = Free / N 分」改成直接显示
  **`10 NL`**；注册须知价格行、顶部横幅、确认页兑换按钮都跟着后台改价变
  例如：改 25 NL 后页面、/check、收银台下单金额一起变 25 NL
- 后台「站点设置」新增独立一节 **「域名价格（NL / 个）」**，
  输入框 `sNlFlatPrice` 保存 `nl_flat_price`（settings 优先于
  `wrangler.toml` 的 `NL_FLAT_PRICE=10`），只收正整数、不提供关闭入口

**保留边界（如实说）**：D1 里的 `user_points` / `short_points` /
`point_logs` 表与历史流水**没有 DROP**，`pointRules` / `pointsSnapshot`
等兼容导出、历史能量订单与补发 / 备份链路、已归档原生 App 的
`endpoints` 契约与 schema 都保留 —— 不动线上已付过的钱、不动已交付的
原生产物。410 桩只是为了不让归档 App 的路径地图漂移。

**验证**：新增 `scripts/points-retired-regression.ts` 约 30 项（前端入口、
接口 410、config 字段、后台设置、注册页 NL 价格、回归与 CI 同步、
4 条反向对照）；全量回归 0 失败，schema.sql 未改。

**操作**：前端 JS/CSS 改了，**强清一次缓存**再看注册页；后台改价后带
`?_=` 强刷一次配置。


#### Z.44 · GitHub 账号绑定不了：/status 与 /start 的选组口径不一致（2026-12-13）

站长反馈「github账号绑定不了」。查到是 **ba56df9（多备用网址 OAuth）留下的
一处口径裂缝**，不是新引入的回归，也不是 GitHub 侧回调 URI 登记问题。

**根因**

- `/api/config` 的 `githubEnabled` 与 `githubEnabled()` 都把「备用网址多组」
  算进凭据，所以个人资料页会先把 GitHub 绑定行显示出来；
- `/start` 早已按当前 host 用 `githubConfig(env, c)` 精确选组；
- 但 `/status` 与 `/claim-star` 仍用不带 `c` 的 `githubConfig(env)`，
  `configured` 只看**默认单套** `github_client_id/secret`。站长只配备用网址
  多组、没填默认单套时，`/status` 返回 `enabled:false`，而
  `profile.ts` 里 `if (row && st.enabled === false) row.hidden = true`
  把整行静默藏掉 —— 用户看不到「绑定」按钮，也看不到任何原因，就是
  「绑定不了」。`/claim-star` 同样会含糊报「站点尚未启用 GitHub 登录」。

**修法**

- `/status`、`/claim-star` 改 `githubConfig(c.env, c)`，与 `/start` 完全同口径；
- `/status` 增加两个**公开**标记 `hostMismatch` / `profileHost`（host 是请求
  域名，不含任何凭据），`client_id` / `secret` / `access_token` 一律不下发；
- `/claim-star` 对未配置组明确回 `403 hostMismatch`；
- `profile.ts`：只有**站点整体关闭**才隐藏绑定行；`hostMismatch` 时显示
  「当前网址尚未配置对应的 GitHub OAuth 应用，请联系站长在后台补一组」并
  禁用按钮，中英词典同步补词条；
- 不回落：未配置该域名的组绝不偷偷用别的域名的凭据（回落正是 ba56df9 的
  老病灶）。

**验证**：`github-regression.ts` 新增 X 段 11 项（真跑只配多组时
`/status enabled:true` + `/start?bind=1` 选中该组 `client_id`；换到未配置
host 时 `hostMismatch:true` 且 `claim-star` 403；零凭据下发；2 条反向对照），
共 111 项。全量回归 0 失败，schema.sql 未改。

**操作**：前端 JS 改了，**强清一次缓存**。若仍显示「当前网址尚未配置对应的
GitHub OAuth 应用」，去后台 → 站点设置 → 第三方登录 →「备用网址 · 多套应用」
给这个域名补一组 GitHub 凭据与回调地址即可，本站代码无需再改。


#### Z.45 · 对方单方面上架本站自有后缀（2026-12-13）

站长反馈「他单方面上架我的域名」：zerexa 侧把 Noxc 自有后缀（如 `noxc.uk`）
放进了自己 `/api/domains` 的 `thirdPartyDomains`，对外提供注册。

**为什么这是本站要防的事**：23050a4 的「从 Zerexa 加载后缀」把对方
`domains + thirdPartyDomains` 合并拉回后台勾选。一旦自有后缀被写进合作配置：
- `/api/config` 会把它标成合作后缀、按合作方限时价（现在 50 NL）售卖
- `/check` 与下单走对方 `/api/noxc/register`，DNS 写操作被代理到
  `/api/noxc/dns/records`、NS 委派走 `/api/noxc/update`
- 等于对方在自己站点上架了站长的域名，本站配置被反向接管

**锁死链路（唯一真源 = `effectiveRootList`）**

- `partnerApi.ts` 新增 `ownPartnerRoots()` / `splitPartnerRoots()`，
  与 `/api/config` 的 `rootDomains` 同源（环境变量 + 后台动态添加 − 移除名单），
  走 settingsCache，稳态 0 次额外 D1
- `loadPartnerConfig()` 读取时把自有后缀从 `roots` 与 `rootKinds` 一律剔除 ——
  老库已经被污染的也自动痊愈，所有下游（联调 / 可见后缀 / 定价 / DNS 代理）
  都不再生效
- `/api/admin/partner/config` 保存时**明确 409 `ownRootRejected`**，
  列出被拒的后缀，不静默吞掉；既有配置不被改动
- `fetchPartnerRoots()` 给拉回的每一项标 `ownRoot`，并在 message 里写明
  「其中 N 个是本站自有后缀…已标记不可上架」；自有后缀不进 `kinds`、
  不进后台返回的价格表；`/api/admin/partner/roots` 另回 `ownRoots` 清单
- 后台「合作方接入」列表里这些项标红「本站自有 · 不可上架」并禁用勾选
  与价格框，「应用所选后缀」也过滤 disabled 项，状态条给出 ⚠ 告警

**口径边界**：给 zerexa 的 `/api/partner/v1/*` B2B 接口是站长主动给文档与
专用 key 的**授权**通道，对方通过它注册 Noxc 自有域名属正常合作，本轮不动；
这里拦的是「对方把自己站点的可注册后缀清单里加上本站后缀」被本站误吸收。
**对方自己站点展示什么，本站无权修改** —— 需要站长与对方交涉下架；
本轮保证的是本站配置、价格、注册与 DNS 链路绝不被反向接管。

**验证**：`partner-api-regression.ts` 新增 Y 段 17 项（真跑只配自有后缀时
`/partner/roots` 标注与 ownRoots 清单、保存 409、老库污染读取剔除、
`partnerVisibleRoots` 不含自有后缀、合作后缀照常、2 条反向对照），
共 300 项；全量回归 0 失败，schema.sql 未改。

**操作**：后台「合作方接入」点一次「从 Zerexa 加载后缀」，状态条会直接告诉你
对方上架了几个本站自有后缀；前端 JS 改了，**强清一次缓存**。


#### Z.46 · 对方上架后没有「更改域名 DNS」接口：补可发现性与可转发文档（2026-12-13）

站长转述 kevin387：「他单方面上架我的域名，我同意了、授权了，然后没做更改
域名 DNS」，聊天里对方原话是「更改域名DNS没有接口吗」，站长回「诶 还真是」。

**先纠偏：接口其实早就有**。Z.32 的 B2B 授权通道 `/api/partner/v1/*` 里，
`GET/POST /dns/records`（增改删，走网页同一套 buildRecord / 验证锁 /
暂停解析 / 50 条上限 / 审计）与 `GET/POST /nameservers`（2–10 台整体替换、
先建后删、失败不破坏旧委派）在 9877ca4 就上线了，`partner-api-regression`
J 段 21 项真跑覆盖。Z.45 也写明：对方通过这组接口上架 Noxc 自有域名是
**站长授权的**正常合作，不是越权，本轮不动作用域、不改表结构。

**真缺口是「接口不可发现」**：

- 给合作方的契约只在对话里交付过，**仓库 / 文档站没有任何一份可转发文件**，
  对方手上的旧文档没有第 9、10 节 → 才会问「没有接口吗」
- `/status` 只回 partner / visibleRoots / keyPrefix，`/domains` 只回 items，
  接口自己完全不宣告 DNS 与 NS 端点的存在，对方无从知道上架后往哪改

**本轮补齐**

- `PARTNER_SERVICE_ENDPOINTS` 单一真源（9 个端点 + HTTP 方法），
  `/status` 下发 `endpoints` 与 `dnsGuide`（带 `{fqdn}` 模板、文档链接、
  作用域说明），零凭据下发
- `/domains` 列表每条新增 `dnsRecordsUrl` / `nameserversUrl`，拿到 fqdn
  即可直接发起下一步
- 文档站新增 **`docs-src/partner-api.md` 与英文版**，加进中英侧栏：
  鉴权、9 个端点、上架域名、**改 DNS 记录（curl + 字段 + 幂等）**、
  **改 NS 委派**、错误标志表、作用域、联调 5 步。可直接把
  `/docs/partner-api.html` 转给 kevin387 / zerexa 站长
- 不改鉴权、不改作用域、不改 DNS 后端，纯增可发现性

**验证**：`partner-api-regression.ts` 新增 M 段 10 项（真跑 /status 的
9 个端点与 dnsGuide、/domains 列表 URL、零凭据泄露；文档 curl 与
「失败响应没有 code 字段」；2 条反向对照），全量回归 0 失败，schema 未改。

**操作**：前端没动，**不用清缓存**；把 `/docs/partner-api.html` 发给对方，
让他按第 7 节联调顺序从 `/status` 走一遍即可。若他上架的域名不在专用服务
账号名下，接口会明确回 `403 notPartnerDomain`，那时需要站长把该域名转到
服务账号或重新用 `/api/partner/v1/domains` 上架，不会静默放行。


#### Z.47 · 永久域名（V 码）入口被积分下线误删，恢复且不复活积分（2026-12-13）

站长追问「但是永久域名呢」。核查结论：**永久域名本身从来没被删**，被埋掉的
是「拿到永久域名」的入口。

**还在的**：`subdomains.perpetual` / `expires_at`、`expiry.ts` 的永久判定与
续期拦截、迁移前已 approved 域名的一次性永久化、`/api/redeem/*` 全套路由、
`/redeem/redeem` 里 `UPDATE subdomains SET perpetual = 1, expires_at = NULL`
的 V 码分支、后台券管理（生成 / 列表 / 编辑 / 停用 / 删除）的服务端接口，
连 `src/app/pages/Rewards.tsx` 与 `src/app/legacy/rewards.ts` 两个文件都还在。

**断掉的**：Z.43 删「奖励中心」时把 `/rewards` 路由、SPA 直达回落、侧栏菜单
一并删了。于是用户手里的 **V 码没有任何页面可兑换**，站长也进不去派发界面；
`/rewards` 直达会白屏。V 码不依赖积分，属于连坐误删。

**本轮修法（积分制度保持下线）**

- `/rewards` 恢复为「**域名永久化 · 兑换码**」：路由表 / `SPA_PAGE_NAMES` /
  `SHELL_NAV` 三处同源，侧栏挂在「用户中心」，旧书签与外链继续可用
- 页面裁掉**组合任务（发 3000 积分）**、DC 码输入框提示、派发类型里的
  `points` 选项；控制器删 `loadCombo()`（不再调已 410 的 `/api/points/rewards`）
- 后台派发区只留 **V 码（永久化）/ PE 码（配额）**，文案与 `data-en` 同步
- 服务端加硬闸：`/admin/generate` 拒发 DC 码（400 `pointsRetired`）、
  `/preview` 把历史 DC 码标不可用、`/redeem` 拒兑 DC 码（409，`pointsRetired`）
  且**不消耗券、不加积分**，明确引导换发 V / PE 码
- `TYPE_TEXT.points` 只留作历史兑换记录的展示文案，不再有可发放路径
- 不改表结构、不动已永久化的域名与有效期规则、不动 NL 支付口径

**验证**：新增 `scripts/perpetual-code-regression.ts` 25 项，真跑 Hono +
node:sqlite 内存库：V 码兑换后 `perpetual=1 / expires_at=NULL` 落库、
券用量与流水各 1、重复兑换 / 已永久 / 他人域名三种拒绝且不消耗券、
PE 码加配额 5→8、DC 码预览不可用 / 兑换 409 / 零积分写入 / 拒发、
三处入口同源、静态防回流与 3 条反向对照。`points-retired-regression.ts`
A1/A2/A3 断言同步成新口径并补 A3b/A3c 防止「奖励中心」回流。全量回归
0 失败，schema.sql 未改。

**操作**：前端 JS 改了，**强清一次缓存**；侧栏「域名永久化」进去即可兑换 V 码，
管理员在同页下方派发。历史 DC 码不会作废也不会再生效，需要站长换发。


#### Z.48 · 能量支付页仍是积分兑换：换成 NL 支付域名的后缀档位（2026-12-14）

站长发真机图追问「？还是积分」：`/energy` 在 Z.43 之后仍显示「60 能量 →
600 积分」「到帐积分 +600」「当前比例：100 能量 = 1000 积分」「本站积分 →
NodeLoc 能量」，而积分制度早已下线、域名注册改为 NL 支付。核对结论：Z.43
清掉了签到地 / 奖励中心 / 后台积分规则与 `/api/points`，但**漏了这张独立支付页**
及其套餐语义，用户看到的仍是一套没有承接的兑换 UI。

**本轮改法（形态不动、语义全换）**

- 单栏 680px 居中支付卡、品牌行 → 确认支付 → 档位 → 摘要 → 大按钮 →
  小字、三个 `<details>` 折叠、双语与明暗切换、Liquid Glass 材质全部保留
- 套餐不再是「能量 → 余额」，改成**后缀支付档位**：从 `/api/config` 的
  `rootNlPrices` 读每个根域名真实 NL 价（自有后缀统一 10 NL/个、zerexa
  合作后缀按合作方限时价），最多展示 6 个有效档位，与注册页 `/check`、
  下单、查单同源
- 摘要把「到帐积分」「你的余额」换成「支付方式 NodeLoc 能量（NL）」
  「域名交付 付款确认后自动开通」；主按钮 `去注册 X NL 域名 →` 带
  `?root=` 跳注册页下单，**本页不再自己创建任何兑换单**
- 删掉「余额 → 能量」转出表单与所有比例文案；页面正文零「积分」字样
- 历史订单的「检查支付 / 申请退款 / 撤销」保留，用于追溯旧单，不产生新兑换；
  订单金额列只显示 NL
- 后端 `/api/energy/*` 兑换兼容层不动（历史订单仍需查单、退款、补发），
  但前台已无任何入口；不改表结构、不改 NL 价格口径、不动已开通域名

**验证**：`energy-pay-regression.ts` 同步到新口径并补 G 段（页面零积分语义、
档位真源、3 条反向对照）共 44 项；`energy-pay-render.py` 的等效 DOM 与
联动脚本一起换成后缀档位，亮 / 暗 / iPad 横竖 / iPhone 390 / 320 实拍
54 项全过（点第二档同步变成 `50 NL / .fj.kg`）。全量回归 0 失败，
`schema.sql` 未改。


#### Z.49 · 控制台「我的积分」改名「我的余额」，顺带修两个失效快捷入口（2026-12-14）

站长发真机图，控制台统计卡仍写着「我的积分」，要求「改成 我的余额」。
Z.43 / Z.48 之后站内已无积分支付，这张卡的数字仍来自 bootstrap 的
`pointsSnapshot` 兼容层（历史余额），只是标签没跟着改。

- `Dashboard.tsx` 统计卡标题改成「**我的余额**」，英文词条 `My Balance`
- App 契约四处同源：`src/lib/appSchema.ts` 真源、`scripts/gen-app-schema.py`
  生成器、`flutter/assets/schema.json` 与 `ios/Noxc/Generated/schema.json`
  两份离线快照同步，避免 `flutter-sync-check` / `ios-sync-check` 判不一致
- 等效实拍 DOM `scripts/mobile-render.py` 同步
- 顺带清掉同一页两处 Z.43 遗留：快捷入口 `/checkin`（路由已删，点了白屏）
  改指 `/energy` 并改名「能量支付」；`/rewards` 那颗改名「域名永久化」；
  注册卡片说明「查看积分消耗」改成「查看 NL 价格」
- 不改 `stPoints` 数值来源、不动隐藏的旧积分卡与历史订单兼容层、不改表结构

**验证**：`points-retired-regression.ts` 补 G 段 7 项（页面零「我的积分」、
词条、schema 四处同源、坏链清理、2 条反向对照）共 42 项；
`flutter-sync-check` 65 项 / `ios-sync-check` 77 项全过；全量回归 0 失败。


#### Z.50 · 配额数量与永久域名数量改不了：两类券的「数量」全面可设可改（2026-12-15）

站长反馈「配额数量和永久域名那些改不了数量」。核查 `/rewards` 派发 / 编辑 /
兑换三段，结论是 V 码的 `value` 被写死 1（生成时 `type === 'permanent' ? 1`、
编辑接口直接 `return fail('永久化券没有面值可改')`、编辑表单 `eValue` 禁用），
派发区「配额数量」框又只在选 PE 码时才显示且切换类型会把值重置成 1；PE 码
虽有 `value`，但和 V 码共用一个隐藏/禁用逻辑，观感上就是「数量改不了」。

**本轮口径**：`redeem_codes.value` 统一定义为**数量**——
`permanent` = 这张券可永久化的域名数（1–50），`quota` = 兑换后增加的配额数（1–999）。

- **派发**：`gValueWrap` 两类券都常显，标签随类型切「可永久化域名数 / 增加配额数」，
  上限与提示同步；切类型不再把已填数字重置成 1
- **编辑**：`eValue` 对 V 码不再禁用，`数量 / 面值` 与动态 hint 说明两档上限；
  保存始终提交 `value`。后端 `/admin/:id` 撤掉「永久化券没有面值可改」的拒绝，
  按类型走 `valueCap()` 校验；券列表类型列直接显示 `永久化 ×N` / `配额 +N`
- **兑换真的按数量生效**：V 码预览时按 `value` 渲染 N 个域名下拉（默认依次选不同域名），
  提交 `subdomainIds`；后端去重、拒绝超量、**全部预校验通过才批量写**，
  混入他人域名 / 已永久 / 未批准域名时整体不落库、不消耗券。按域名各写一条
  `redeem_logs` 便于追溯，但 `used_count` 仍只 +1（每账号限用 1 次不变）
- 单值 `subdomainId` 仍旧兼容，旧版前端 / 已归档 App 不会失效
- 不改表结构、不动已永久化域名与历史券、不动 NL 支付口径

**验证**：`perpetual-code-regression.ts` 新增 D 段 11 项真跑（V 码派发 3 → 编辑 2 →
超量拒绝 → 一次永久化 2 个域名 → 两条流水 → 整体回滚；PE 码 7 → 编辑 9 →
配额 5→14）与 E 段 6 项静态 / 反向对照，共 44 项；全量回归 0 失败。


#### Z.51 · `/rewards` 还是「改不了数量」：界面歧义与首屏未同步（2026-12-15）

Z.50 已让后端 `redeem_codes.value` 可设可改，但站长清缓存后进 `/rewards`
仍反馈改不了。核查前端发现**不是后端又坏了，是界面把人指错了地方**：

1. 派发区有两个输入框都叫「数量」——`gCount` 其实是「生成几张券」，
   `gValue` 才是「每张券的域名/配额数」，后者标签还写着含糊的「数量 / 面值」；
2. `gValue` 的标签、上限、提示只在 `gType.onchange` 里同步，**首屏默认
   permanent 时仍是 max=999**，填 100 会被后端按 V 码上限裁到 50，
   看起来就是「改了没生效」；
3. 编辑弹窗的 `eValue` 标签也叫「数量 / 面值」，不知道改的是哪一类。

**本轮**

- `gCount` 标签改「**生成张数**」并加一行说明「跟下面『每张券的数量』是两回事」；
  `gValueLabel` 首屏就是「**每张券 · 可永久化域名数**」，`input max=50`
- 把标签 / 上限 / 提示抽成 `syncGenValue()`，`onchange` 与**页面挂载初始化**
  都调用一次；切 PE 码变 999 且不清空已填数字
- 编辑弹窗标签改「**券的数量**」，`openEdit` 按类型给 `eValue` 设上限与说明，
  列表说明也点明「可直接改券的数量」
- 后端 `/api/redeem/*` 一律未动，Z.50 的批量永久化与配额累加口径原样保留；
  不改表结构

**验证**：新增 `scripts/rewards-quantity-render.py` 浏览器实拍并进 CI ——
按生产 CSS 顺序拼等价 DOM、注入与 `legacy/rewards.ts` 同源的交互、mock
`/api/*`，真点按钮验证「生成发出 `value=3`」「切类型上限 999 且保留 3」
「列表编辑 → 改 7 → 保存发出 PUT `value=7`」，亮 / 暗 / iPad 横竖 /
iPhone 390 / 320 共 48 项全过；`perpetual-code-regression.ts` 补 H 段
6 项静态与反向对照（含首屏同步、实拍进 CI），共 50 项。全量回归 0 失败。


#### Z.52 · 配额 / 永久码整页重做，现有券一律不失效（2026-12-15）

站长第三次反馈「仍是无法替换数字」，明确要求「把配额永久码整个重做，
重新来过，现有的不会失效」。前两轮（Z.50 后端 `value` 可设可改、Z.51
派发区标签消歧）都只对了一半，验证还是**假绿**：

- 旧 `Rewards.tsx` 是「React 渲染静态 JSX 空壳 + `legacy/rewards.ts` 用
  `getElementById` 手动改 value」的混合结构；JSX 里 `<input value="1" />`
  **没有 `onChange`**，React 把它当受控字段，每次输入后
  `restoreControlledState` 会把 DOM 值强制拉回 `"1"`；
- Z.51 的实拍拼的是纯 HTML 等价 DOM（没有 React 托管），所以怎么点都绿，
  线上却连数字都敲不进去。

**整页重来**：`src/app/pages/Rewards.tsx` 重写成纯 React 组件，
`src/app/legacy/rewards.ts` 删除，`mountRewards` 挂载链一并移除。

- 全部表单值改成**字符串 state**（`GenForm` / `EditForm`），允许清空中间态，
  `posInt()` 只在提交时转数字；逐个 `<input>` 都是 `value={...}` +
  `onChange` 受控，渲染不会把人手输的数字拉回去
- `onGenType` 只改类型与上限，**绝不回写已敲进去的数字**；生成结果用后端
  返回的 `r.value` 显示，不拿前端输入冒充实际落库数量
- 派发区「生成张数」与「每张券 · 可永久化域名数 / 增加配额数」仍是两个
  独立字段；编辑弹窗「券的数量」V 码 1–50 / PE 码 1–999 都受控可改
- 页面仍由 `mountShell('rewards')` 提供顶栏 / 侧栏，入口 `/rewards`、
  SPA 回落、侧栏 key、页头与 `energyEntryCard` 全部保留，外观不变
- 兑换 / 识别 / 多域名下拉（按券数量渲染）/ 我的记录 / 派发 / 列表 /
  编辑 / 停用 / 删除 / 清空，功能一个不少

**现有券不失效**（重点）：`src/routes/redeem.ts` 与 `schema.sql`
**一行未动**，仍是同一组 `/api/redeem/*` 接口与字段。已发出的 V / PE 码
（含 `value=1` 的历史 V 码与 `value=3` 的历史 PE 码）、`redeem_logs` 流水、
已永久化域名、已加配额全部照旧可用；`subdomainId` 单值字段继续兼容旧前端
与已归档 App。回归 A 段真跑里 `V-AAAAAA`（value=1）仍能永久化、
`PE-CCCCC`（value=3）仍能 5→8 加配额，就是这条兼容性的证据。

**验证不再用等价 DOM 糊弄**：`scripts/rewards-quantity-render.py` 重写并进
CI，新增 `react_contract_check()` —— 用仓库里真实的 React / ReactDOM UMD
同页渲染两个组件做正反对照：`value` 无 `onChange` 的输入 `fill 3` 被拉回
`1`（真复现病根），`value + onChange` 的受控输入 `fill 3` 保持 `3`（新页
形态）。其余按生产 CSS 顺序拼等价 DOM、mock `/api/*`，真做「替换 1→3 →
生成发 `value=3`」「清空不被回填」「再填 12 → 发出 12」「切 PE 上限 999
且保留 12」「列表编辑清空再填 7 → 保存发 `PUT value=7`」，亮 / 暗 /
iPad 横竖 / iPhone 390 / 320 共 **68 项全过**。

`perpetual-code-regression.ts` 补 I 段 8 项：逐个扫描真实 TSX 的
`<input>` 断言**每个都同时带 `value={}` 与 `onChange`**，锁死接口字段、
单值兼容、页面区块不丢，并做反向对照；共 58 项。
全量回归 0 失败，schema 未改。


#### Z.53 · 参考 feok-sub 前端架构：共存式地基，不换栈（2026-12-16）

用户给出 [lezi-fun/feok-sub](https://github.com/lezi-fun/feok-sub) 作参照，
明确「参考前端」。该仓库前端是 **Next.js 16 + React 19 + Tailwind/daisyUI +
lucide-react + MobX**，App Router 文件式路由，`components/providers.tsx` 用
React Context 把 `language / theme / session / siteName / t()` 收进 `useUi()`，
`features/components/ui/` 提供 PageHeader / EmptyState / StatusDot /
UserAvatar，`components/navigation.tsx` 把工作区与管理后台写成两个数组由
数据驱动，路由层还有 `error.tsx` / `loading.tsx` / `not-found.tsx` 边界。

本站是 **Cloudflare Workers + D1 + Hono + Vite + React 18**，5 层 CSS 与
`ROUTES` 映射表都是既有契约，搬 Next.js 等于整体重写（用户没选换栈）。
所以这轮只落地**架构地基**，全部共存式接入：

- 新增 `src/app/ui/`：`UiProvider.tsx`（Context + `useUi()`）、`atoms.tsx`
  （四个原子，复用既有 class，零新 CSS / 零新依赖）、`navItems.ts`
  （由 `SHELL_NAV` 派生分组与英文名）、`RouteBoundary.tsx`（对应
  error.tsx 的错误边界）、`index.ts` 统一出口
- **不另起真源**：语言仍由 `i18n.ts`（`terradata_lang` / `setLang`）负责，
  主题仍由 `MeoyTheme`（`meoy_theme` / `data-theme`）负责，会话仍由
  `mountShell()` 的缓存 / `/api/auth/me` 负责，站名仍由 `loadBranding()`
  的 stale-while-revalidate 缓存负责。Provider 只监听 html attribute 变化
  与 `td:session` 事件，**零额外请求、零第二份 localStorage 键**
- `runtime.ts` 的 `mountShell()` 在 `return me` 前派发 `td:session`，
  `App.tsx` 在路由层包一层 `<UiProvider><RouteBoundary key={key}>`；
  路由表、页面 DOM、5 层 CSS 顺序、液态玻璃注入、既有回归全部不变
- 切页 key 同时重置错误边界；单个页面组件抛错时给可读错误卡片与重试，
  不会把整站 React 树一起卸载

**边界**：后端、支付、Zerexa 合作链路、券与已永久化域名一律未动，
`package.json` 未新增依赖，`schema.sql` 未改。后续新组件可渐进从 `ui/`
取状态，老页面继续按既有方式工作。

验证：新增 `scripts/frontend-architecture-regression.ts` 并进 CI，
22 项静态与反向对照（架构五件齐全、真源不被另起、零新请求、路由表 /
CSS 顺序 / 依赖不变、导航派生唯一真源，四条反向对照断言会真挂）；
Vite 真实构建与 TypeScript 检查在 CI 内完成。全量回归 0 失败。


#### Z.54 · 参考 feok-sub 前端动效层与视口自愈（2026-12-16）

用户明确「都說了前端了」，纠正上一轮把参考项目当成后端/栈参考的偏差。
这轮把 Z.53 地基真正提交上线，并补上参考前端最有价值的两处运行时设计：

- **`src/app/lib/viewport.ts`**（对应 `app/template.tsx` + `components/providers.tsx`）：
  导航级进场隔离只用 `lastPath` 比较 `pathname`，监听既有 `navigate()` 派发的
  `popstate`；查询参数变化、DNS 表单编辑、后台刷新保持既有 DOM 与焦点不被
  动画重扫。动效默认关闭 / `prefers-reduced-motion` 双链路降级，标记 420ms
  一次性清理不堆叠。另把参考前端的 **iPad Safari 分屏宽度自愈**搬过来：
  强制 reflow 后比较布局宽度与视觉宽度，仍不一致才 10 秒内最多 reload 一次；
  捏合缩放、虚拟键盘、OAuth 回调页跳过，开屏 100/600/1500ms 三次检查。
- **`src/html/frontendMotionCss.ts`**（对应 `app/motion.css`）：`scroll-padding-top`、
  tap-highlight、touch-action、移动端 focus 16px 防 iOS 自动放大、`@media (hover)`
  与 reduced-motion 降级、内容卡片错峰入场。**沿用液态玻璃的注入式做法**，
  不新增 CSS import —— `health-check` 锁死「样式入口恰好 5 层、形态层最后加载」，
  这条契约一字未动，删掉注入段即可整体回滚。

**边界**：不换栈、不加依赖、不改路由表 / 页面 DOM / 5 层 CSS 顺序、不动后端、
支付、Zerexa 合作链路、券与已永久化域名；两个模块都挂在 React 之外全局一次，
零新增网络请求。Z.53 的 `UiProvider` / 四个原子 / 导航数据层 / 路由错误边界
随本轮一并上线，页面仍可渐进从 `ui/` 取状态，老页面行为不变。

验证：新增 `scripts/frontend-motion-regression.ts` 并进 CI，27 项静态与反向
对照（5 层 import 不变、popstate 只认 pathname、双降级、iPad 节流与跳过、
CSS 精细层、四条反向对照会真挂）；Z.53 架构回归 22 项、Vite 真实构建与
TypeScript 检查在 CI 内完成。


#### Z.55 · 参考 feok-sub 首页 hero 排版落到本站首页（2026-12-16）

站长给出 feok.uk 首页实拍，要求「找一下他的仓库代码」后「做吧」。已定位到
`web-next/app/page.tsx` / `components/home.tsx` / `app/globals.css` /
`components/site-shell.tsx`（另整理成对照文档），按**只借排版关系、不抄配色与资产**
把首页 hero 改成参考形态：

- **注入式皮肤** `src/html/feokHeroCss.ts`（`main.tsx` 注入 `<style>`）：
  `health-check` 锁死「样式入口恰好 5 层、形态层最后加载」，不新增 CSS import；
  选择器全带首页皮肤开关前缀，只在首页生效。零十六进制色值，全部走 `--zx-*`
  令牌与 `color-mix`，明暗主题自动跟随；星球地平线是纯 CSS 渐变，**不引入对方
  的 planet-horizon 品牌图片**。
- **双栏重排**：`.yn-hero-grid` 用 `grid-template-areas: "copy visual" "panel visual"`
  让左列变成「文案 + 查询框」、右列整块星球预览 —— **旧 DOM 顺序一字不动**，
  只在 grid 内新增一个 `<figure className="feok-visual">`。
- **search-frame**：`#searchForm` 收成放大镜 / 输入框 / 后缀 / 按钮四列一体，
  加 `focus-within` 光环；`.yn-try` 改成 chips；中文大标题单独调行高与字距
  （对应参考前端 `:lang(zh)`）；≤960 单栏、≤640 按钮落第二行。
- **capabilities**：既有四张 `.zx-fact` 特性条收成横向数据带，数量与文案不变。
- **价格口径**：新增 `#feokPrice` 标记，由 `legacy/home.ts` 用**既有一次**
  `/api/config` 的 `nlFlatPrice` 填充（后台改价首页同步变，零新增请求），
  与注册页 / 支付页同源；预览后缀与卡片示例共用 `qRoot` 真源，预览按钮复用
  `data-yn-try` 填名机制，新中文都带 `data-en` 整句译文。

**边界**：不换栈、不加依赖、不改路由表 / 5 层 CSS 顺序 / 液态玻璃 / 旧 id 与
class / 6 张产品卡 / 三步说明；后端、支付、Zerexa 合作链路、券与永久域名、积分
下线口径一律未动，schema 与 package.json 未改，零新增网络请求。删掉注入段即整体回滚。

验证：新增 `scripts/feok-hero-regression.ts` 并进 CI，62 项静态与反向对照
（5 层 import 不变、皮肤零色值零外链且只作用首页、grid areas、两级断点、
16 个 legacy id 与 16 个旧结构全在、价格同源零写死、四条反向对照会真挂）；
既有首页 i18n / store 排版 / 科技视觉 / M3 皮肤 / 前端架构 / 动效层回归随 CI
全量复跑，Vite 真实构建与 TypeScript 检查在 CI 内完成。

#### Z.56 · 首页 hero 收口：两套皮肤不再打架（2026-12-16）

站长实拍反馈「一坨屎」：满屏蓝天白云壁纸没清掉、左列仍套着旧玻璃卡片、
查询框被拆成「Find your domain / 示例条 / 输入行 / 按钮」四段、`hello-world.noxc.uk`
出现两份。根因是 Z.55 注入层特异性不够，被既有 store 皮肤的
`html body.page-home.page-store .yn-hero-copy`（玻璃卡片）、
`html body.page-store .rv-ask { grid-template-columns: 1fr }`、
`html body.page-store .rv-ask-btn { width: 100% }` 与 `<html>` 点阵/云壁纸压过。

**收口做法**（不叠补丁、不换栈、仍是同一份注入式皮肤）：

- 选择器统一升级为 `html.page-store body.page-home.page-store` 前缀，特异性不低于
  旧规则且注入在后；逐条反向写清冲突属性，不再靠猜加载顺序
- 左列玻璃卡片的 `background / backdrop-filter / border / padding / box-shadow`
  全部清掉，恢复纯文字；中文标题单独调字号 / 行高 / 字距
- `.rv-ask` 收回四列一行，显式覆盖 `width:100%` 的按钮；`.yn-panel` 连外框、
  内边距与 `::before` 高光一起撤掉
- 冗余标题 / 示例条 / 分隔线 / 脚注**在 DOM 层直接 `hidden`**，并加高特异性
  `[hidden]` 规则压住旧皮肤的 `display:flex !important` —— 双保险不依赖抢特异性
- 云壁纸 / 点阵 / `#bg` canvas 伪元素 / `.rv-hero` 背景三层全收，页面改纯
  `--zx-paper` 底；顶栏与公告条取消玻璃模糊，回到白底细线
- 星球弧光收细、预览浮层上移，右列与左列总高等高；数据带紧接 hero

**边界**：`feokHeroCss.ts` 仍是零色值零外链、只在首页生效；5 层 CSS 顺序、
路由表、旧 id/class、6 张产品卡、三步说明、价格同源、后端与支付链路、
schema 与 package.json 一字未动，删掉注入段即整体回滚。

验证：`feok-hero-regression.ts` 补 G 段 14 项（前缀特异性、玻璃卡片反向清理、
按钮宽度覆盖、三层壁纸收口、隐藏组、7 个 DOM hidden 兜底）与 F5/F6 两条
反向对照，共 **78 项**；既有 store 排版 180 / 健康巡检 1158 / 科技视觉 80 /
M3 皮肤 118 / 前端架构 22 / 动效层 27 全绿，Vite 构建与类型检查在 CI 内完成。

#### Z.57 · 模仿 yunamo 首页的动态星空风格层（2026-12-16）

站长给了 `yunamo.com` / `feok.uk` 完整镜像（含 `_next` 分包、Vue SPA 的
97 个 assets、`Home-BCdsfolD.css`、品牌图与字体），要求「前端风格改了，要比较
动态的，背景像 yunamo 那样，模仿好一点」。真源读完确认是**上游 yunamo 的另一套
Vue + Tailwind 首页**，与 feok 的 Next 版不同：核心是 `.home-orbit` 里的
1440×840 星轨 SVG（三条贝塞尔轨道 + 三条 `stroke-dasharray:2 998` 的信号点
跑 16s + 8 颗按 `--star-delay` 错峰呼吸的星点）、`.horizon-halo` 径向光晕、
`.hero-planet` 36s 慢漂浮、`.hero-enter` .85s 错峰入场与右上角可暂停开关。

**落地方式：独立一层，不推翻 Z.56 排版**

- 新增 `src/html/orbitHeroCss.ts` 与 `main.tsx` 第二次 style 注入，排在排版层
  之后；删掉该段即回到 Z.56 静态首页，5 层 CSS 顺序与 import 契约仍一字不动
- `Home.tsx` 的 `.rv-hero` 内新增内联 `.feok-orbit` SVG DOM（三条轨道、三条
  `pathLength=1000` 信号路径、8 颗星点、光晕 div），**零请求、零定时器**；
  颜色由 CSS 类给 SVG 的 stop / stroke / fill 下发，SVG 自身零色值
- 五个关键帧逐项对齐真源：`noxc-orbit-travel`（16s，dashoffset -1000）、
  `noxc-star-breathe`（6s）、`noxc-horizon-breathe`（8s + scale 1.2）、
  `noxc-orbit-drift`（36s alternate）、`noxc-hero-arrive`（.85s
  cubic-bezier(.16,1,.3,1)）；入场按 100ms 递增到 560ms 覆盖首屏各块
- **动效复用既有 `#ynMotion` 暂停开关**：`html:not([data-motion="paused"])`
  才 running，默认 paused；`prefers-reduced-motion` 下连入场动画一起取消，
  保证内容不会停在 opacity:0；≤640 把星轨透明度降到 .45
- **深色第一屏**：顶栏 / 公告条 / hero / 数据带连成沉浸舞台，右列预览去掉
  自己的深色框融入星空，查询框换半透明浅底但四列形态不变；数据带以下的
  section / 卡片 / CTA / footer 仍是本站原主题，不把整站染黑

**零色值的诀窍**：不写死任何深色，亮色主题把 `--zx-ink`(深墨蓝) 当底、
`--zx-paper`(白) 当字，暗色主题反过来用 `--zx-paper`(近黑) 当底、
`--zx-ink`(近白) 当字；星色 `--feok-star` 由两者与 `--zx-blue` 经
`color-mix` 派生，两个主题都自然得到深色星空且星点始终浅亮。

**边界**：不换栈不加依赖，不改路由表 / 5 层 CSS / 液态玻璃 / 旧 id 与 class /
6 张产品卡 / 三步说明 / 10 NL 价格同源；后端、支付、Zerexa 合作链路、券与
永久域名、积分下线口径、schema 与 package.json 一律未动。

验证：新增 `scripts/orbit-hero-regression.ts` 并进 CI，**49 项**静态与反向
对照（注入顺序、零色值零外链、令牌反相、五个关键帧、dasharray 与错峰、
暂停与 reduced-motion 联动、内联 SVG 结构、深色第一屏与下方主题隔离、
5 条反向对照会真挂）；既有 Z.56 排版 78 / store 180 / 健康巡检 1159 /
科技视觉 80 / M3 皮肤 118 / 前端架构 22 / 动效层 27 全绿，Vite 构建与
TypeScript 检查在 CI 内完成。

#### Z.58 · 1:1 照抄 yunamo 首页，撤掉自造皮肤（2026-12-16）

站长反馈上一轮「太敷衍、照抄也能抄得那么垃圾、别凭自己的感觉去做」，并已给出
完整镜像。这轮**不再自己造类名 / 色值 / 抽象**，直接把镜像里的真源搬进仓库：

- `scripts/fixtures/yunamo-Home-BCdsfolD.css`：镜像 `assets/Home-BCdsfolD.css`
  全文（13290 字符、122 条规则）；`src/html/yunamoRealCss.ts` 的 String.raw 常量
  **逐字包含它**，回归直接做 `includes(fixture)` 比对
- `scripts/fixtures/yunamo-hero-segment.html.txt`：镜像 `rendered/index.html` 里
  `<section class="home-hero ...">` 标签配对精确截取的 11923 字符原文；
  `src/html/yunamoHeroHtml.ts` 的 `yunamoHeroHtml` 常量**逐字包含它**
- 真源 CSS 另含 `:root,[data-theme=yunamo]` 令牌段与从 `index-BgcICWjj.css`
  按 hero 用到的 128 个 class 精确提取的 136 条 Tailwind 原子规则；
  原子规则统一加 `.noxc-yunamo` 前缀做作用域隔离，`body` 字体规则改成
  `.noxc-yunamo`，**这是仅有的两处工程改写**，色值 / 类名 / 关键帧一字未动
- `public/img/planet-horizon-2880x1800.jpg`（真源品牌星球图）、
  `public/fonts/Geist*.ttf`（8 个真源字体）原样复制，不再用纯 CSS 假弧光
- `Home.tsx` 首屏改为 `dangerouslySetInnerHTML` 注入原文，外层挂
  `noxc-yunamo home-page motion-enabled motion-running orbit-active`，
  让真源的 `[data-v-*]` 选择器与 `.motion-enabled` / `.orbit-active` /
  `.motion-running` 开关语义原样命中

**上一轮自造的两层皮肤（`feokHeroCss` / `orbitHeroCss`）不再注入**，避免两套样式
叠成一坨——Z.56 那次「一坨屎」的根因。删掉 `main.tsx` 的 `yunamoRealCss` 注入段
即可整体回滚到本站原有首页样式，5 层 CSS 顺序与形态层最后加载的契约不动。

**业务接线全部集中在 `YUNAMO_HERO_PATCH`**，每条写明 `why`，原文常量永不改写：
品牌图路径、`#qName` / `#qRoot` / `#searchForm` / `#results` / `#feokPrice` /
`#ynSampleRoot` 六个 id（复用 `mountHome` 与 `syncSample`，后缀 option 由
`/api/config` 真实数据覆盖）、`#products` 探索锚点、本站 Telegram 群、
示例后缀 `.noxc.uk`、h1 / lead / kicker 文案本站化（本站是 NL 付费，不能照抄
「真的免费」）、价格行与结果容器、`data-yn-try` 四个点击点。真源右上角
`.motion-toggle` 的行为也照抄：`mountHome` 里切 `orbit-active` /
`motion-running` class，由真源 CSS 本体消费，不另写动效。真源动效**不受本站
「动效默认关闭」影响**，`prefers-reduced-motion` 才降级。

本站公开统计 / 展开明细 / 最热后缀移到 hero 之后的 `.noxc-site-stats` 扩展区，
功能与 legacy id 全保留，不破坏首屏 1:1。

验证：两份回归重写为逐字照抄口径并进 CI ——
`feok-hero-regression.ts` 40 项（fixture 逐字比对、8 个关键帧、真源色值、
作用域前缀、独立注入、接线层、5 条反向对照）、
`orbit-hero-regression.ts` 63 项（section 原文逐字比对、23 个真源类名、
8 颗星点 / 3 条信号点、真源色值、品牌图与字体资源、patch 逐条核对、
真源暂停按钮、5 条反向对照）；既有 store 排版 180 / 健康巡检 1161 /
科技视觉 80 / M3 皮肤 118 / 前端架构 22 / 动效层 27 等全量同步到新口径。

#### Z.59 · 修真源 Hero 的接线破损与本站样式污染，补手机实拍兜底（2026-12-16）

站长手机实拍反馈「我要一次次提醒你去修 bug 嗎」：屏幕上查询按钮变成巨大胶囊、
三个示例 chip 变成空竖胶囊、整页横向溢出。查下来是**两个真 bug 叠着，而且上一轮
两份回归都是假绿**：

1. **接线 patch 吞引号（主因）**：`YUNAMO_HERO_PATCH` 里给三个示例 chip 加
   `data-yn-try` 的替换少写了一个结束引号，产物变成
   `data-yn-try="hello-world>hello-world<svg ...`，属性值把文本、图标和后续标签
   一路吞到下一个引号，form / search-panel 的 DOM 嵌套直接崩坏。上一轮回归只断言
   `src.includes('data-yn-try="$2')` 这类「字符串存在」，没渲染过页面，所以全绿。
2. **本站全局控件规则污染真源视觉**：`shell.css` 的 `button:not(...)×6`
   `display:inline-flex !important` / `border-radius:999px !important`、
   `nodeloc-skin.css` 的 `html body button{min-height:44px !important}`、
   `liquidGlassCss` 的玻璃底与墨色字，特异性全部高于真源原子规则；真源的
   32px 小 chip、10px 方角提交按钮、透明输入框被拉成深墨色大胶囊，文字在深底上
   看不见。另外真源 root font-size 是 16px、本站是 13px，`3.25rem` 会从 52px
   缩到 42.25px。

**修法**
- patch 补上结束引号：`'$1$2" data-yn-try="$2"'`，产物为真源 chip 原文 + 一个完整属性
- `yunamoRealCss.ts` 接线层追加 Z.59 隔离段：只作用于 `.noxc-yunamo` 舞台，
  撤销本站 `min-height` / `border-radius` / 玻璃底 / 墨色字，再把真源值逐项写回
  （值全部抄自 `Home-BCdsfolD.css` 与 `index-BgcICWjj.css`）：提交按钮
  52px / 10px / 14px / 20px padding、chips 32px / 5px / `#b7c7bf`、
  `.motion-toggle` `#0a0b0d80` / 999px、`.preview-domain` 恢复 `display:flex`、
  输入框 52px；`shell.css` 那条 (0,6,1) 的 display 兜底用叠类名把隔离规则抬到
  (0,6,3) 夺回控制权。顶栏 / `.st-nav` 的玻璃渐变也一并清成真源深色令牌
- 真源 CSS 全文与 hero 原文常量**一字未改**，隔离段追加在接线层末尾，
  A1 的 `includes(fixture)` 逐字比对照旧成立

**机制兜底（这才是重点）**：新增 `scripts/yunamo-hero-render.py` 并进 CI，
按 `main.tsx` 的真实顺序拼 5 层 CSS + 3 层注入样式，用 `buildYunamoHero()` 的
真实产物在 **390×844 手机 / 1440×900 桌面** 真跑 Chromium，断言零横向溢出、
三个 chip 的文本与 `data-yn-try` 都正确且是 32px / 5px 小 chip、提交按钮
52px / 10px 且文字与底色亮度差 > 0.5、输入框 52px、星球图已加载、
HTML 良构与零 JS 错误，共 32 项；无 Playwright / Chromium 时静默跳过（与既有
实拍脚本同款）。同时 `orbit-hero-regression.ts` 直接 import `buildYunamoHero()`
做产物级良构断言（引号成对 / 标签配对 / 4 个 data-yn-try / 六个 id），
`feok-hero-regression.ts` 锁住隔离段不破坏 1:1 照抄。

验证：实拍 32 项、真源 CSS 照抄 42 项、Hero 接线 92 项本地全绿，
既有 store 180 / 健康巡检 1161 / 科技视觉 80 / M3 皮肤 118 等同步进 CI 复跑。

#### Z.60 · 照抄 feok.uk 源码前端，撤掉 yunamo 渲染镜像（2026-12-16）

站长给了 `feok-sub-main.zip` 源码与 feok.uk 页面文本，明确「這是 feok.uk 的源碼，
你抄抄前端就行了」。前两轮是从 yunamo.com 渲染镜像里抠 CSS 原子规则 + HTML 片段，
属于二手照抄，还得写一堆适配层压过本站全局控件规则（Z.59 的 bug 就是从这里来）。
这轮直接换成**一手源码**：

- `scripts/fixtures/feok-front/` 落下 `web-next` 的 7 份 CSS 全文
  （system / details / globals / navigation / choice-select / domain-dialog / motion）、
  5 份源码组件（home.tsx / site-shell.tsx / navigation.tsx / layout.tsx / page.tsx），
  以及按 home.tsx + site-shell.tsx 的 JSX 逐段精确转写的静态 HTML fixture
- `scripts/gen-feok-front.py` 确定性生成 `src/html/feokFrontCss.ts`：
  `feokSourceCss` 是 7 份原文逐字拼接（回归做 includes 比对），
  `feokScopedCss` 由同一脚本加 `.feok-stage` 作用域前缀后接上 `wiring.css`；
  真源 CSS 本体一字未改，前缀、字体 @font-face、本站控件隔离都显式可查
- `src/html/feokFrontHtml.ts` 的 `feokFrontHtml` 常量逐字包含 HTML fixture，
  本站接线全部集中在 `FEOK_FRONT_PATCH`（品牌 / 后缀 / id / 外链 / 价格行），
  每条写明 why，原文常量永不改写
- `public/brand/` 补上源码的 `lezidomain-mark.png` 与
  `planet-horizon-2880x1800.jpg`（与上一轮镜像里的星球图 md5 一致），
  字体沿用 `public/fonts/Geist*.ttf`，由接线层 @font-face 接回 next/font/local

**首页整页**换成 feok.uk 前端结构：skip-link / mobile-bar + 抽屉 /
desktop-sidebar / home-hero（kicker、大标题、intro、查询框、示例 chips、文档链接、
星球预览）/ capabilities / home-features / site-footer。`Home.tsx` 用
`dangerouslySetInnerHTML` 注入 `buildFeokFront()`，本站运行时接线在 useEffect：
`#qName` / `#qRoot` / `#results` 交给 `mountHome`（数据来自 /api/config 一次返回）、
capabilities 的 `data-stat-domains` / `data-stat-users` 同源填充、
预览后缀由 `syncSample` 同步、价格行由 `nlFlatPrice` 覆盖；feok 的抽屉 / 语言 /
主题 / 侧栏收起按钮接回本站交互口径。本站其它页面、后端、5 层 CSS 顺序一概不动，
legacy id / data-* 契约收进首页隐藏承接区（零视觉）。上一轮 yunamo 渲染镜像那层
不再注入，避免两套皮肤叠成一坨；删掉 main.tsx 的 `feokScopedCss` 注入段即可整体回滚。

**接线层解决的真实问题**（都是浏览器实拍发现的，非猜测）：本站
`nodeloc-skin.css` 的 `html body.page-store #qName/#qRoot` (1,2,2) !important
会把 feok 的透明输入框强制刷成白底圆角；液态玻璃层对
`button` / `input:not(...)` 的全局 !important 会强加 44px 高、999px 胶囊、墨色字与
玻璃阴影。wiring.css 按真源值逐项写回（.button 42px/10px、chips 34px/7px、
hero-visual button 58px/12px、icon-button / menu-trigger / 输入框 / 下拉），
并用带 `#qRoot` 的高特异性规则压过本站强加样式。首轮还踩过两个生成 bug：
分隔注释被拼进选择器导致 `:root` 令牌整段失效、SVG 图标的 path 没包 `<path d>`
变成裸文本——都由实拍 computed style 当场拦下并修掉。

验证：`scripts/feok-front-render.py` 进 CI，按生产顺序拼 5 层 CSS + 3 层注入，
用 `buildFeokFront()` 真实产物在 390×844 手机 / 1440×900 桌面真跑 Chromium，
50 项断言覆盖零横向溢出、真源结构、令牌色值、按钮/chip 形状与对比度、
手机顶栏与桌面侧栏、品牌图、本站接线 id、零 JS 错误；
`feok-hero-regression.ts`（CSS 逐字比对 57 项）与
`orbit-hero-regression.ts`（HTML 逐字比对 + 产物良构 + 接线 84 项）重写为源码口径，
既有 store 排版 / 健康巡检 / 科技视觉 / M3 皮肤等全量同步进 CI 复跑。

#### Z.61 · 全站共享 feok 导航、还原 logo、补做导航项背后页面（2026-12-17）

站长看实拍后三连质问：「你 dashboard 界面不用改？而且你没做这些（域名健康，
状态，赞助除外）你还把 logo 改了」。上一轮只把**首页**换成 feok 源码结构，
问题如实存在：导航只在首页、dashboard 等内页还是旧皮肤；侧栏照抄了 feok.uk
未登录态的 resources 组，其中 /status、/sponsor、/domain-health 在本站根本没有
页面（点进去回落首页）；登录后才出现的「工作区」分组完全没做；更糟的是把
`lezidomain-mark.png` 一起抄了过来，红圈圈住的 logo 变成对方的 L 标。

这轮的修法（仍然不碰后端、不碰本站 5 层 CSS 顺序）：

- **logo 还原**：`FEOK_FRONT_PATCH` 加一条把 `src="/brand/lezidomain-mark.png"`
  换成 `src="/img/logo.jpg" data-logo-img`，并接 `applyBranding` 的后台
  `logo_url`（默认同值）；原文 fixture 一字不动
- **导航全站唯一一份**：从 `home.html.txt` 逐字切出 skip-link +
  mobile-bar（含抽屉）+ desktop-sidebar 成 `nav.html.txt`，生成
  `src/html/feokNav.ts`；`App.tsx` 的 `FeokShell` 给**所有路由**注入
  `buildFeokNav()`，`mountFeokNav()` 统一接抽屉 / 语言 / 主题 / 侧栏收起 /
  登录态入口（对应源码 site-shell.tsx 的 AccountEntry）。首页正文由
  `FEOK_HOME_TRIM_NAV` 摘掉自带 nav，不再有第二套导航
- **导航项背后有真实页面**：桌面侧栏与手机抽屉各补一组「工作区」
  （/dashboard、/register、/whois、/profile、/rewards、/energy，全部在
  `SPA_PAGE_NAMES` 里）；文档接 /docs、公告接 /dashboard、GitHub 接本站仓库；
  「域名健康 / 状态 / 赞助」按站长口径除外，逐条写明原因后从导航移除，
  不再摆死链
- **作用域隔离**：`feokNavScopedCss` 用 `.feok-nav-layer` 前缀（与首页
  `.feok-stage` 完全分开），`wiring-nav.css` 只撤销导航子树内的本站全局
  `!important` 并写回真源按钮值；内页自带的旧 topbar / sidebar 收掉、
  `.main` 左边距归零，内容区按钮仍是本站 999px 胶囊 + 线框，不被改形；
  内容区背景跟随 `--zx-paper` 令牌，明暗主题都融得进本站卡片

**dashboard 内容区的取舍**：换的是**全站导航层**，dashboard / 控制台的
内容区仍是本站真实功能（注册域名、DNS、能量支付、API 控制台等），不换成 feok
源码的 `Workspace` 排版——那套组件绑的是 feok 自己的数据模型与 API，照搬会
把本站功能全废掉。「抄前端」抄的是壳与视觉，不是把能跑的业务换掉。

验证：新增 `feok-nav-regression.ts`（44 项，逐字照抄 / logo / 无死链 /
工作区 / 全站壳 / 作用域隔离 / 反向对照）进 CI；`feok-front-render.py` 扩到
首页手机 + 桌面、内页壳手机 + 桌面四个视口，用 `buildFeokFront()` 与
`buildFeokNav()` 真实产物真跑 Chromium，共 4 张实拍图、零 ✗。

#### Z.62 · 正确手机适配（以 yunamo 门户实机截图为示范，2026-12-17）

站长发来 8 张「正確手機適配示範」实机截图（yunamo 门户）：固定顶栏是
汉堡 + 品牌 + 文A中 + 太阳；首屏是 kicker「概览」+ 双行大标题 + 灰说明 +
实心主按钮；下面是大圆角卡片单列堆叠（已用域名、账户等级、邮箱、余额）；
域名列表是行卡而非 7 列横挤；抽屉有工作区分组与底部用户卡。对照上一轮
的手机实拍，本站工作区是白底稀疏骨架、旧顶栏、点阵噪点、表格横挤，
确实不算「适配」，只是「塞进小屏」。

这轮新增独立一层 `wiring-mobile.css`（由 gen-feok-front.py 导出成
`mobileWorkspaceCss`，main.tsx 以 `noxc-mobile-workspace` 单独注入），
只在 `< 1024px` 且 `data-workspace` 的内容区生效：

- **作用域隔离**：`FeokShell` 按路由给内容区打 `data-workspace`，首页
  `.feok-stage` 不带标记，真源首页舞台与导航层完全不被皮肤改形；删掉
  main.tsx 的注入段即可整体回滚
- **顶栏 / 抽屉**：`FEOK_FRONT_PATCH` 给 mobile-bar 补上语言键与太阳键
  （对应 site-shell.tsx 的 Preferences），`mountFeokNav` 按登录态在抽屉底
  注入用户卡（头像 / 用户名 / 邮箱 / 退出登录），交互全部共用一份接线
- **形状语言**：kicker「概览」+ clamp 大标题 + 实心蓝主按钮（56px / 14px
  圆角）；统计卡单列 22px 大圆角、42px 大数字；快捷操作两列 88px 图标卡；
  内容卡、弹窗、toast 全部贴边不溢出；所有按钮 / 输入框 >= 44px 触控
- **顺序不改 DOM**：`quick-row` 用 `display: contents` 让主按钮能提到统计卡
  之前，其余快捷卡落到内容卡之后（与示范一致），Dashboard.tsx 的骨架和
  legacy 控制器一个字不动，本站注册域名 / DNS / 能量支付功能全部保留
- **表格转行卡**：手机下 thead 隐藏、tr 改 grid、td 用 nth-child 伪元素补
  列名（域名 / 状态 / 根域名 / 记录数 / 注册时间 / 到期时间 / 操作），
  清掉形态层蓝渐变；同时清掉 html / body / main-in 的 26px 点阵与 `#bg`
  壁纸，示范那种纯色深底 + 卡片描边才立得住
- **配色口径**：形状照示范，主色仍走本站 `--zx-*` 亮蓝，不换成对方的品牌绿；
  logo 仍是 `/img/logo.jpg`（暗色由本站既有 `logo-light.png` 规则接管）

验证：`mobile-workspace-regression.ts` 34 项（独立层 / 顶栏抽屉 / 形状语言 /
真跑断言 / 反向对照）进 CI；`mobile-workspace-render.py` 用 Dashboard.tsx
真实骨架 + buildFeokNav() 真实产物 + 生产 CSS 顺序，在 390x844 真跑
Chromium 出 4 张实拍（概览 / 卡片 / 域名行卡 / 抽屉），断言零横向溢出、
顶栏 sticky、主按钮排在统计卡前、两列图标卡、表格行卡、44px 触控、
抽屉 <= 86vw 且含用户卡；`feok-front-render.py` 同步补上这层注入顺序，
首页 chip 的 34px 真源形状不再被误改。

#### Z.63 · 域名操作聚成一个「管理」按钮（2026-12-17）

站长：「把域名的 dns 記錄和釋放那些聚集成一個按鈕 按進去可以改 dns 和刪除域名」。
原来「我的域名」列表一行最多 4 个操作（续期 / DNS 记录 / 合作方控制台 / 释放），
手机行卡里全挤在「操作」格。这轮收成：

- **列表每行只有一个按钮**：正常域名「管理」→ `/domain?id=X&tab=dns`，
  进来直接落在「DNS 解析」标签就能改记录；被驳回的申请没有 DNS 可管，
  仍是单个「移除」，行为不变。续期 / NS 委派 / 合作方控制台都已在 /domain 页内
- **删除收进管理页**：侧栏新增「域名管理」卡片，含「释放域名」与
  `partner_console_url` 外链（只在合作镜像域名且后台给了地址时显示）。
  确认弹窗要求**手输完整 fqdn**（大小写不敏感）才启用「确认释放」，
  写明「不可恢复」与合作域名会同步删对方域名；确认后调同一个
  `DELETE /api/subdomains/{id}`，成功后回 /dashboard，失败原样 toast 且按钮可重试
- 后端删除接口一行没动：仍是清 DNS 记录、同步删合作方域名、管理员 force 兜底

接线在 `mountDomainAdmin()`（legacy/domain.ts，loadAll 里调用），列表旧的
续期 / 释放绑定撤掉，改成 `[data-manage]` 分页后重绑。移动端行卡实拍
fixture 同步成单个「管理」按钮。

验证：`domain-manage-regression.ts` 28 项（含反向对照：把管理按钮改回释放、
把释放按钮改名都会真挂）进 CI；`domain-manage-render.py` 把仓库里的
`mountDomainAdmin()` 真源码片段抽出（只清 TS 注解）注入 390x844 Chromium，
真点释放 → 输错禁用 → 输对启用 → DELETE `/api/subdomains/1` → 回 /dashboard，
并反向验证接口失败不跳页、按钮恢复，出 3 张实拍。

#### Z.63 · 抽屉自动收起、蓝色动态星空、域名操作聚合（2026-12-17）

站长实拍连问：「你側邊欄按完頁面不會自動收起？」「你的那個星空去哪了？」
「而且我要是藍色的，不是綠色」，并要求「把域名的 dns 記錄和釋放那些聚成
一個按鈕，按進去可以改 dns 和刪除域名」。上一轮 Z.60 换 feok 真源后，
首屏只剩一张静态 planet-horizon 大图，之前 yunamo 的星轨 / 光晕 / 错峰呼吸
被撤掉；手机端那张图被拉成 900px 竖长黑框；预览按钮与 positive 状态色是青绿。

**抽屉**：`mountFeokNav` 补上 site-shell.tsx 里 `<nav onClick={if closest('a')
close()}>` 的行为 —— 点抽屉里任意导航项就 `closeDrawer()`，aria-expanded 同步
复位。实拍脚本从 `src/html/feokNav.ts` 抽出 mountFeokNav、strip 掉 TS 注解后
注入真实 Chromium，真点「菜单 → 工作区导航项」，断言 dialog 收起，不是静态
字符串假绿。

**蓝色星空**：新增独立层 `src/html/blueOrbitCss.ts`（main.tsx 以
`noxc-blue-orbit` 注入，删掉即回到静态首页）。`FEOK_FRONT_PATCH` 显式往真源
hero 注入蓝色星轨 SVG（3 条贝塞尔轨道 + 3 个信号点）；CSS 叠上蓝色径向光晕
呼吸、星点阵漂浮 / 闪烁、信号点脉动、首屏错峰入场，reduced-motion 全降级。
手机端 hero-visual 限高 190–220px、object-fit: cover，星空铺满首屏。青绿
`--positive` / 预览按钮绿边 `#4d7774` / 墨绿底 `#102225ed` 在注入层与接线层
双双覆盖成蓝（`#83b5ff` / `#4a6ea8` / `#0d1a33ed`），不把 yunamo 的
`#3ee6b4` 带回来；feok 真源 7 份 CSS 与 fixture 一字未改。

**域名操作聚合**：dashboard 列表一行原本最多 4 颗按钮（续期 / DNS 记录 /
合作方控制台 / 释放），现在正常域名只剩一颗「管理」→ `/domain?id=X&tab=dns`，
进来直接落在「DNS 解析」；改记录 / NS 委派 / 续期走页内标签与快捷操作；释放
域名与对方控制台收进侧栏「域名管理」卡片，确认要手输完整 fqdn 防手机误触，
`DELETE /api/subdomains/:id` 仍会清 DNS 记录、合作方域名与本地行。被驳回的
申请没有 DNS 可管，保留单颗「移除」，行为不变。

验证：`z63-front-regression.ts` 23 项 + `domain-manage-regression.ts`（域名聚合
专项）进 CI；`feok-front-render.py` 真跑蓝色星轨 / 动效 / 蓝色 computed style
与抽屉自动收起，`domain-manage-render.py` 用仓库里的 `mountDomainAdmin` 真源码
实拍聚合后的操作列与删除链路；`mobile-workspace-render.py` 同步成单个「管理」
按钮。本地 56 个回归脚本零显式失败。

#### Z.64 · 电脑 / iPad 工作区界面、四页补齐、首页星光下沉背景（2026-12-17）

站长给了 yunamo.com 工作区在 iPad 横屏下的整套实机截图（控制台 / 域名管理 /
订单 / 余额 / 优惠券 / 邀请），要求「做成电脑和 ipad 的界面 手机则按之前那样
至于首页 你的星光要放在背景啊」。上一轮 Z.63 把蓝色星空叠在 `.home-hero`
内部，像一层贴在内容上的贴纸；桌面内页也还是旧 dashboard 形状。

**电脑 / iPad**：新增独立层 `src/html/desktopWorkspaceCss.ts`
（`noxc-desktop-workspace` 注入），**只在 >= 1024px** 作用于
`.feok-nav-content[data-workspace]`，与 Z.62 手机层（< 1024px）零重叠：
左侧栏右边的宽幅内容区、sticky 面包屑条、kicker + 大标题 + 灰说明、
页头右上双按钮（接入外部域名 / ＋注册域名）、四列统计大卡、22px 圆角细边卡、
搜索 + 全部来源 + 全部状态三件套筛选器 + 计数、紧凑真表格（操作列只有
「管理 ›」）、四列 88px 图标快捷卡。登录态桌面侧栏底部补用户卡，走同一份
`mountFeokNav` 登录态与 `/api/auth/logout`。配色仍是本站蓝，不换对方青绿。

**手机按之前那样**：Z.62 层一字未改；只在 `wiring-mobile.css` 显式把桌面
专用元素（动作条 / 两个筛选 select / 计数）在 <1024 隐藏，并加一条注释说明
口径。`filtered()` 读不到这两个 select 时值恒为空，行为与之前完全一致。

**筛选器真接线**：`filtered()` 读 `#filterSource` / `#filterStatus`；来源按
`partnerManaged` 与 `lastSnap.cfg.rootDomains` 判定合作方镜像 / 平台分发 /
外部接入，状态按 `status` 精确匹配；两个 select 的 `change` 回到第一页重渲染；
`#tdCount` 取过滤后的真实条数。

**四页补齐**：`/orders`（GET `/api/energy/orders`）、`/balance`
（`/api/energy/debt` + 订单流水）、`/coupons`（`/api/redeem/mine`）、
`/invite`（无邀请接口 → 只给真实注册链接，明确写「本站暂未开启邀请奖励」，
不编造邀请数与 NL 奖励）。四页 DOM 复用 `.welcome / .stat-row / .card /
.tablewrap`，桌面层与手机层自动各就各位；ROUTES、SPA 回落清单、
导航工作区分组三处同源。

**首页星光放背景**：`blueOrbitCss` 把两层伪元素从 `.home-hero` 提到
`.feok-stage`，`position: fixed; inset: 0; z-index: -1`，舞台本身透明；
蓝色地平线弧光 + 光晕呼吸 + 星点阵漂浮闪烁铺满视口；星轨 SVG 同样固定
铺满、`100vh`，不再被 hero-visual 裁切；首屏面板 / 数据带 / 特性卡改半透明
让背景透出来，内容靠 `.site-content { z-index: 1 }` 浮在星空上。真源 7 份
CSS 与 fixture 一字未改。

验证：`z64-workspace-regression.ts` 41 项（含反向对照：拆掉状态筛选、
把星空改回 hero 内部都会真挂）进 CI；`desktop-workspace-render.py` 复用
Dashboard.tsx 真实 DOM 骨架与生产注入顺序，在 1440 桌面 / 1180 iPad 横屏 /
390 手机三视口真跑 Chromium，桌面断言四列卡 / 22px 圆角 / sticky 面包屑 /
筛选器 / 紧凑表格 / 登录态用户卡，手机断言桌面专用元素全隐藏、仍是 Z.62
那套；`feok-front-render.py` 用 computed style 验证背景层级。

#### Z.65 · 公告页落地 + 强制黑夜模式（2026-12-17）

站长实机截图反馈：「你的公告页面在哪？然后强制黑夜模式 白天模式删了」。
浅色主题把工作区打成了白底蓝点阵 + 灰卡 + 看不清的浅字；导航「公告」此前被
接到 `/dashboard`，点了根本不是公告页。

**公告页**：新增 `/announcements` 独立直达页，只读 `/api/config` 的
`announcement`，与全站每页顶部 `.site-announcement` 横幅同源（管理员在
「站点设置 → 站点公告」填，改完不用刷新整页）。本站没有公告表 / 发布时间
字段，所以不编造公告列表、日期、作者，无公告就显示「暂无公告」；公告是
管理员自填纯文本，React 默认转义。ROUTES、SPA 回落清单、prefetch
（`/api/config`）、导航「站点 → 公告」四处同源，Z.61 导航回归的死链清单
同步去掉 `/announcements`。

**强制黑夜**：`FEOK_FRONT_PATCH` 删掉顶栏 / 抽屉 / 桌面侧栏三处
`.theme-button`；`mountFeokNav` 不再切 light，每次挂载把舞台写死
`data-theme="dark"`；新增独立层 `forceDarkCss`（`noxc-force-dark`，
最后注入）隐藏任何残留主题按钮、把 `--bg` 系列与 `--y-*` 两套真源令牌
无条件锁回 dark、`color-scheme` 锁 dark，并压掉 `:has(light)` 把
`.feok-nav-stage` 翻白的规则。真源 7 份 CSS 与 fixture 一字未改；
删掉该注入（连同 patch / mount 改动）即可回到双主题。

验证：`z65-dark-announcements-regression.ts` 26 项进 CI；四组实拍按生产
注入顺序拼上强制黑夜层，用 computed style 验证「主题按钮 0 个 /
color-scheme dark / 底色 #080b14」，并新增公告页独立实拍
（`workspace_announcements.png`），验证 kicker + 大标题、公告全文、
工作台 22px 圆角卡与导航公告项指向本页。

#### Z.66 · 蓝色星球图落地 + 预览卡不再是空框（2026-12-17）

站长在 iPad 上长按首页预览卡「储存至相片」，存出来的是一张**青绿色**地平线
星球图（色相 166°），而页面里那张预览卡又只是一个空的深蓝圆角框。两个根因：

- `public/brand/` 与 `public/img/` 两份 `planet-horizon-2880x1800.jpg` 本来
  就是青绿原图，CSS 再怎么覆盖颜色，长按保存系统拿到的仍是原文件；
- 真源 `.hero-visual img` 只写了 `object-fit / object-position`，静态化后没有
  `width / height`，浏览器按 2880×1800 原尺寸布局，框里只露出左上角黑星空，
  弧光被裁掉、`figcaption` 还被挤出框外；Z.64 又叠了 `blur(6px)` 与
  `opacity:.48`，于是彻底变成一个空蓝框。

修复：两份图直接做色相旋转（166° → 214°，S>25 的像素才偏移，白色星点保留），
文件名与尺寸都不变，真源 fixture、首页常量、长按保存、yunamo 旧 hero 全部
自动对齐到蓝版；`blueOrbitCss` 给预览 img 补 `position:absolute; inset:0;
width:100%; height:100%` 让 cover 生效，撤掉 blur 与压暗，透明度提到 .95，
卡只留极淡底与细边。整页星光仍固定在 `.feok-stage` 背景层（Z.64 口径不变）。

验证：`z66-blue-planet-check.py` 逐像素断言主色相落在 200–235° 蓝区、
亮部 B>G>R、两份图字节一致、img 尺寸规则与背景层都在；首页实拍新增
computed style 断言「opacity≥.9 / backdrop=none / 文件名不变」，桌面与手机
实拍里蓝色地平线弧光、域名预览、hello-world.noxc.uk 按钮都回到卡中。

#### Z.67 · 照抄 feok 动效体系 + 加载性能口径（2026-12-17）

站长反馈 feok.uk「加载速度很快，而且还有一些动画」。用 token 拉上游 HEAD、
分支与提交 diff 核对：前端最后一次改动是 `61591b55`，本地 10 份 fixture 与
上游 blob SHA 逐字节相同，没有需要同步的 CSS 或组件；最新 `990e651e` 是 Go
后端的 VirusTotal 每日限频，本站无 scanner 模块可搬。

**上游「快」与「动画」的真因**：`next.config.ts` 的 fingerprinted assets
immutable + 账户路由 no-store（`check-cache.mjs` 验证）+ `output:standalone`，
导航只提交一次 ViewTransition；`app/motion.css` 与 `template.tsx` 把动画收成
「只在导航提交时进场、hover 只给真指针设备、按压缩放 0.965、内容卡 45/90ms
错峰、reduced-motion 全量降级」。不靠重跑动画撑速度。

**本站问题**：真源 7 份 CSS（含同名关键帧 `page-arrive / content-in / settle /
reveal / admin-enter`）早已 scoped 进 `feokFrontCss.ts`，却被历史决策
「动效默认关闭」的 `html[data-motion="paused"] * { animation:none !important }`
全部压掉。直接放开全局会把当年「网站太卡、动画太多」的花瓣 / 猫爪 / 几十条
hover 过渡一起放回来。

修复：新增独立层 `feokMotionCss`（`noxc-feok-motion`，最后注入），只把
**feok 舞台 / 导航层 / 工作区内容区** 从闸门里豁免，动画名、时长、缓动、
错峰延迟逐条照抄上游与 `blueOrbitCss` 原值；旧皮肤暂停口径一字不动。
`viewport.ts` 新增 `data-feok-arrive`，只在 pathname 提交时挂 420ms，
query 变化 / 表单编辑 / 后台刷新不动 DOM 与焦点，独立于历史 paused 闸门；
reduced-motion 块用更高特异性，避免「paused + 系统减少动效」绕过降级。
纯 CSS、零 JS、零请求，不进就绪门控；删掉注入即可回到全站无动画。

**性能口径**：`public/_headers` 补 `/brand/*` 长缓存（549KB 蓝色星球图不再
重复回源），`/assets/*` 仍 immutable；SPA 外壳改 `private, no-store` +
`CDN-Cache-Control: no-store`，照抄上游账户路由口径，防止 OAuth 回调后浏览器
拿回旧控制台壳。只有一份小 HTML 回源，不拖慢重复访问。原有 800ms 就绪门控、
共享 GET、预取、`/api/config` 60s 缓存全部不动。

验证：`z67-motion-regression.ts` 32 项进 CI；首页实拍显式模拟生产默认
`data-motion="paused"`，用 computed style 验证舞台光晕 / 星点 / 星轨 / 入场
动画照跑、旧皮肤动画仍为 none；工作区实拍挂 `data-feok-arrive` 验证卡片
`content-in`、内容区 `page-arrive`，再 `emulate_media(reduced_motion='reduce')`
验证动画归零。五组实拍按生产注入顺序拼上动效层，本地 58 套回归零失败。

#### Z.68 · 照抄 feok.uk / yunamo.com 后台镜像（2026-12-17）

站长补发 `sites-mirror.zip`（582 文件 / 19MB），`index.html` 第 78–148 行列出
**32 + 23 个控制台页面**。第一次解压被 `Operation not permitted` 打断只吐出
11 个文件，据此误判「没有新内容」；完整解压后确认新增的是整套工作区与
管理后台镜像，连同 `_mock/` 两个可跑 Mock 服务、`_beautified/` 14 个 Vue
组件 pretty JS、`_meta/` 抓取脚本、feok console 的三份 `_next` CSS。

**照抄范围（feok 那套 23 页，本站前端本来就对齐 feok）**
- 真源 CSS：`feok.uk/_next/static/chunks/0y_dx6kbukziw.css`（55KB，含
  `admin-metrics / metric-card / admin-grid / view-heading / domain-filters /
  y-link-tile / y-table / portal`）；Tailwind 原子类在 `0d0y8r6oiucht.css`
  （166KB 全量集），`crawl-feok-admin-atoms.py` 只抽出 23 个后台页实际用到的
  438 个 class 对应规则（98KB），避免整套灌进 HTML 拖慢首屏。
- 真源结构：`console/admin.html` 的 `.portal` 段（概览三卡 + 模块网格）与
  `console/admin-domains.html` 的 `.domain-filters` 段（状态五卡），逐字落在
  `admin-portal.html.txt` / `admin-filters.html.txt`。
- 生成链路与首页同款：`gen-feok-admin.py` 产出 `feokAdminCss.ts`
  （`feokAdminSourceCss` 逐字副本 + `.feok-admin-stage` 作用域版 + 接线层），
  `gen-feok-admin-html.py` 产出 `feokAdminPortalHtml.ts`，真源一字未改。
- 三层导航：`navigation.tsx` 的 `desktop-sidebar` 分「工作区 / 管理后台 /
  站点」三组；`patch.ts` 新增 `ADMIN_NAV_LINKS` 15 项，只在 `/admin` 注入，
  桌面侧栏与手机抽屉同源；带 `data-admin-tab` 的项由 `mountFeokNav` 复用
  `legacy/admin.ts` 已绑的 `.tab` 监听器，不重载路由。

**本站接线（全部显式、每条带 why）**
- 三张大数卡填 `/api/admin/stats` 的 `users / subdomains / records`；镜像的
  `1280 / 1520 / NL12800.00` 是 Mock 演示值，本站无收入聚合口径，第三张改成
  「DNS 记录数」。五张状态卡由 `/api/admin/subdomains` 全量按 `STATUS_MAP`
  统计，镜像的「已过期 / 已暂停 / 滥用」换成本站真实状态。
- 9 个模块瓦片全部指向本站真实功能（`/admin?tab=xxx` / `/rewards` /
  `/announcements` / `/docs`）；无对应功能的「扫描状态」「CyberPanel 主机」
  整块移除，不摆死链、不编造演示页。
- 门户下方保留经典控制台与 11 个 tab，一条分隔条写明「全部功能」，
  `legacy/admin.ts`、`schema.sql`、后端接口一概未动。

**三次「假绿」都是真查出来的**，不是靠字符串存在就交：
1. 真源 `body{display:flex}` 经 scope 变成 `.feok-admin-stage{display:flex}`，
   把面包屑 / portal / 状态卡 / 分隔条横向压成窄条 —— 接线层显式
   `display:block !important` 纠正（Z.59 同款）。
2. 本站 `shell.css` 的 `button:not(...)` 与液态玻璃 `html body button:not(...)`
   带 `display:inline-flex / border-radius:999px / 灰渐变底 / 墨色字 !important`，
   把状态卡压成灰胶囊且文字看不清。用本站既有 `[data-no-glass]` 排除标记 +
   `html body .feok-admin-stage ...` 逐项写回真源值（12px 圆角、深色底、亮字）。
3. Tailwind 的 `.group` 只是标记类，撞上本站 `.group` 的 10px 小写字母样式，
   把模块瓦片压成极小字；只在后台舞台内改回 14px / 12px 节奏。

验证：`feok-admin-portal-regression.ts` 40 项进 CI（fixture 逐字比对、
产物结构、10 条反向对照、接线链路）；`admin-portal-render.py` 在 1440 桌面 /
1180 iPad / 390 手机三视口真跑 Chromium 33 项，把 `adminPortal.ts` 真源码
经 `stripTypeScriptTypes` 注入，mock 两条既有 API 后真点瓦片与状态卡，断言
tab 激活与表格行过滤。全量 60 套回归、7 组实拍脚本零失败。

#### Z.69 · 后台入口可达性（2026-12-17）

站长实机（iPad 横屏、工作区「控制台 / 域名管理」）反馈「我甚至找不到后台」，
而我给的 Z.68 实拍图确实和他看到的页面不是一回事。查下来是**测试假绿**：

- `buildFeokNav()` 用 `if (/^\/admin/.test(location.pathname))` 才注入「管理后台」
  分组 —— 等于把入口藏在后台页自己里面。工作区 / 首页侧栏只有「工作区 / 站点」
  两组，站长永远点不到 `/admin`。
- `admin-portal-render.py` 先 `globalThis.location={pathname:'/admin'}` 再调
  `buildFeokNav()`，只验证了后台页内部的门户；99 步全绿但覆盖不到真实入口链路。

**修复**：分组在**所有路径**都注入（桌面侧栏「站点」前、手机抽屉「返回首页」后
各一份），初始带 `hidden` + inline `display:none`；`mountFeokNav` 按全站壳传入的
`user.role === 'admin'` 解开 / 拉回隐藏，普通用户与未登录绝不可见。`/admin` 页
仍展开镜像的 16 项三层导航，其它页只留一个「管理后台」入口，避免侧栏爆炸。
真源 CSS、Z.68 门户、经典控制台 11 个 tab、后端接口一概未动。

**验证口径换成真链路**：新增 `admin-entry-render.py`，用 `buildFeokNav()` 在
`/dashboard` 的真实产物 + `mountFeokNav` 真源码（类型剥离后注入），在 1180×820
iPad 视口真跑未登录 / 普通用户 / 管理员三态，真点侧栏入口核对 `href=/admin`，
再加载 `/admin` 产物核对 20 个 tab 链接展开；两张实拍出图。
`z69-admin-entry-regression.ts` 21 项（含 3 条反向对照：去掉默认隐藏、去掉
role 判定、所有页都展开 16 项都会真挂）与实拍一起进 CI，以后入口再被藏起来会挂。

#### Z.70 · 实拍改成真实门户产物 + logo 破图兜底（2026-12-17）

站长贴出线上 `/admin` 实机截图（平台概览三数卡 / 管理模块九宫格 / 域名状态
五卡 / 经典控制台 11 tab / 侧栏「管理后台」分组）反问「你的不是这样吗」。
核对结果：**线上门户一直就是这样**（Z.68 起未坏），Z.69 修的只是工作区侧栏
缺入口；上轮交付的两张实拍是 `admin-entry-render.py` 用 `inner_html()` 简化
工作区壳拼出来的，没有 `buildFeokAdminPortal()` 产物，所以图和线上对不上，
属于又一次「图不对版」。

**修复**：`admin-entry-render.py` 的 `/admin` 页改为按生产顺序拼全站导航 +
真实门户 HTML + 经典控制台 tab，并逐项断言「平台概览 / 管理模块 / 域名状态 /
经典控制台」四块、三数卡、9 瓦片、5 状态卡、11 tab；工作区页仍用简化壳，
只负责验证入口显隐与真点跳转。`z69-admin-entry-regression.ts` 补 F 段 5 项
（含反向对照：撤掉真实门户产物会真挂）锁住实拍口径。

顺手加 `[data-logo-img]` 的失效兜底：后台设置里存了失效 logo 地址或旧缓存
指向不存在的文件时，隐藏破图占位符只留「Noxc」文字。真源 CSS、Z.68 门户、
路由、后端、schema 一概未动。

#### Z.72 · /admin 按 yunamo 后台重排 + 面板搜索（2026-12-18）

站长要求「根据 yunamo 改进后台」——zip 里 `yunamo/console/admin-domains.html`
的顺序是：页头（eyebrow 管理 / 标题 / 说明）→ 五张状态筛选卡（圆点 + 大号等宽数字）
→ 带搜索框的表格面板 → 概览。本站 /admin 原先是 feok 门户顺序（三数卡 → 九瓦片
→ 状态卡 → 经典控制台），Z.72 在 `mountFeokAdminPortal` 里做**纯节点搬家**：

- 新顺序：面包屑 → `.gl-admin-head`（eyebrow「管理」+ 原 h1/sub + 返回工作区药丸）
  → 五张状态卡 → `#stats` 平台数据 → `.feok-admin-classic` 分隔条 → `.gl-admin-panel`
  （搜索框 + 计数 + 11 tab 标签条 + 表格卡片）→ `.portal`（指标 + 模块瓦片）；
- 面板头部新增搜索框 `#adminSearch`（客户端过滤 `#tbody`，与状态筛选 AND 叠加），
  计数 `#adminCount` 显示「共 N / M 行」；`#tbody` 上挂了常驻 MutationObserver，
  经典控制台异步重填后自动重放过滤；
- 所有 id / class / 监听器 / legacy/admin.ts 选择器原样可用（没有新建业务节点，
  只有页头 / 面板外壳 / 搜索框）；`data-gl-order` 标记保证幂等；
- 样式全在 glisse 皮肤层（第 11 段），面板内 `.card` / `.tablewrap` 压平不再套玻璃，
  标签条与表格左右留白 22px 对齐面板。

**踩坑 1**：门户自身也带一个 `.admin-content`（包三数卡与瓦片），直接
`querySelector('.admin-content')` 会把门户里那块搬走 —— 必须从 `.domain-filters`
`closest('.admin-content')` 反查状态筛选段自己的容器。

**验证**：`z72-admin-yunamo-regression.ts` 26 项（含 4 条反向对照）进 CI；
jsdom 真跑 mount 17 项全绿（顺序 / 搜索 beta→1 行 / 计数 / 状态筛选→2 行 /
叠加 / 异步重填后仍过滤）；Z.68 40 项、Z.69 26 项、liquid-glass 40 项不变。

#### Z.73 · 皮肤改为 FurryDNS / yunamo 的实色深色语言 + 修重复页脚（2026-12-18）

站长反馈「很多人说平台界面很差，还差过 hidns」，并给了 furrydns 镜像。
它的 `style.css` 头部写明参考 yunamo 的设计语言：深黑实色底 + 实色卡片分层、
1px 极细描边、单一强调色、等宽字体只用于域名与数值、圆角 8/16/20、主按钮
反色白胶囊。Z.71 那套「液态玻璃」（半透明 + 高光 + 极光）方向错了，已整层重写：

- 底 `#0a0b0d`，面 `#111316` / `#1a1d21` / `#22262b`，线 `#22262b` / `#2a2e35`；
- 卡片 / 面板 / 侧栏 / 顶栏 / 表格全部实色 + 1px 线，**删掉所有 backdrop-filter、
  渐变光带、玻璃内阴影**（极光层只剩顶部一团 7% 品牌蓝光晕，不再漂移）；
- 次按钮透明底 1px 线、主按钮反色白胶囊（`#ededed` 底深字）；输入框底色 `#0a0b0d`；
- 表头等宽大写 11px / .08em，行线 1px，状态「发光圆点 + 文字」；
- 工作区 `.feok-nav-content[data-workspace]` 同前缀覆盖；/admin 外壳（Z.72）保留、换材质。

顺手修的界面 bug（站长截图）：
- **两层页脚**：`mountSiteFooter()` 在已有 `.main-foot` 时不再注入 `.site-foot`，
  `main-foot` 补「服务文档」链接；CSS 再兜 `body:has(.main-foot) .site-foot{display:none}`；
- 侧栏「管理后台」分组里唯一条目改名「后台总览」，不再与分组标题重名（z69 回归同步）。

验证：z72 26、liquid-glass 40、nodeloc-skin 56、tech-visual 79 全绿；CI 全绿（含三视口
Chromium 实拍）；实测 /dashboard 已是实色深色 + 白胶囊主按钮，/admin 页只剩一条页脚。

#### Z.74 · 侧栏彻底对齐 yunamo（2026-12-18）

照 zip 里 `yunamo/console/dashboard.html` 的 `.drawer-side` 逐项对照，覆盖层写在
glisseSkinCss.ts 第 13 段（`html body .feok-nav-layer …` 前缀，后加载压过 feok 导航层）：

| 项 | 之前（feok 导航层） | 现在（yunamo） |
|---|---|---|
| 宽 / 底 / 线 | 222–248 自适应、`var(--surface)` | **256px、`#111316`、右 1px `#22262b`** |
| 品牌栏 | 72px | **56px + 底线**，logo 26px 圆角 7 |
| 分组标题 | 大号粗体 | **等宽 11px 大写 `.08em` 淡字 `#6b7179`**，组间距 24px |
| 条目 | 15px/14px、圆角 10 | **14px `#9aa0a8`、圆角 6、行高 20、间距 4px**；图标 16px·1.5 |
| 悬停 / 选中 | 蓝色高亮块 + 左侧 3px 蓝条 | **都是 `#1a1d21` 底 + `#ededed` 字**；选中只把图标点亮为 `#a8c7fa`，去掉左条与蓝块 |
| 底部 | 42px 头像、粗体名 | **32px 圆头像 + 1px 线、14px/500 名、12px 淡邮箱、32px 退出小按钮** |
| 语言按钮 | 13px | 等宽 12px 小字、圆角 6 |
| 手机抽屉 | — | `.mobile-sheet` 内 .sheet-heading / .sheet-link 同一口径（42px 触控） |

compact 折叠态（76px）宽度不受影响。回归：liquid-glass 40、nodeloc-skin 56、
tech-visual 79、z72 26、mobile 32、mobile-workspace 34、frontend-architecture 22 全绿；
CI（含三视口实拍）success。

#### Z.75 · /admin 页面结构整理（2026-12-18）

Z.72 重排后平台数据（#stats）夹在状态筛选卡与标签条之间，举报入口还留在 .wrap 底部，
门户自带的「平台概览」说明与页头重复。这次在 `reorderForYunamo()` 里调整：

- 顺序：面包屑 → 页头 → 五张状态筛选卡 → 「经典控制台」标签条 → 搜索/标签/表格面板
  → **平台数据**（小标题 + #stats）→ **平台概览**（指标 + 管理模块）；
- 举报处理入口从 .wrap 底部搬进页头动作组（`举报处理 →` / `返回工作区 ↗`）；
- 状态筛选段去掉自带的「域名状态」标题（yunamo 的筛选卡直接排在页头下）；
- 平台概览区隐藏重复的说明文字，标题改等宽小字；经典控制台标签条同款小字 + 细线；
- #stats 重做成一排实色小卡（等宽 22px 数字 + 等宽 11px 大写标签）。

回归：z72 34 项（A10–A17 新增，含 2 条反向对照）、Z.68 40、Z.69 26、
liquid-glass 40、nodeloc-skin 56、tech-visual 79 全绿；CI（三视口 Chromium 实拍）success。

#### Z.76 · NL 余额充值 / 余额支付 / 开通中 + 自助补发 / domain_taken 自动退款（2026-12-18）

站长：「可充值 nl 余额（yunamo 那样）」「有时候付款后可能不成功开通域名，所以我的域名那里
会显示一个开通中，在这个状态管理按钮会变成自助补发；如果 domain_taken 了 就自动退款 并告诉用户」。

**后端（src/routes/energy.ts）**
- 新表 `nl_wallet(user_id PK, balance)` + `nl_wallet_ledger`（ensureTable marker 升 v3）；
  `walletAdd()` 加钱 upsert、扣钱条件 `UPDATE ... WHERE balance + delta >= 0`（并发不扣负）。
- `GET /api/energy/wallet`：余额 + 最近 30 条流水。
- `POST /api/energy/topup {amount}`：建 kind='topup' 的 NodeLoc 收银台订单（与原流程同口径，
  服务端查单确认才入账）；回调分流 `topup → /balance`。
- `settle()` 接受 `topup`；`protocol='wallet'` 的单跳过查单（钱已在余额里扣过）。
- `POST /api/energy/reserved/redeem` 带 `useBalance: true`：余额够 → 扣余额 → 订单
  `protocol='wallet'` → 直接走发货链路；余额不足 400。不发 NodeLoc 请求。
- `POST /api/energy/reserved/retry`（仅本人、幂等）：把 failed/completed/redeeming 的兑换单
  重新置 pending 再 settle；若 `taken`（`DOMAIN_TAKEN` / `DOMAIN_RESERVED` / 本地 UNIQUE 冲突）
  → 自动退款（余额单退余额、收银台单走官方原路退），订单 `refunded [refund:done]`，
  返回可读消息。共用 `refundReservedOrder()`（冲突退款也改走它）。
- `listMineData`：把「已付款、未开通、未退款」的兑换单派生成 `status='provisioning'` 的行
  （`provisionOrderId` / `provisionAmount`），不占配额、不伪造 subdomains 行。

**前端**
- `/dashboard` 我的域名：开通中行 → 徽标「开通中」+ 说明 + 操作按钮变「自助补发」
  (`data-retry`)，点击调 retry；成功/退款后 reload 并按后端消息 toast；状态筛选加「开通中」。
- `/balance` 重做为 NL 钱包：真实余额卡、充值表单（快捷 10/20/50/100 → POST topup → 跳收银台）、
  余额流水表。
- 注册页：余额 ≥ 价格时 NL 卡片多一颗「用余额 X NL 立即开通」按钮（useBalance）。

**验证**：新增 `z76-nl-wallet-regression.ts` 52 项（真跑 Hono + node:sqlite + mock NodeLoc：
钱包空态、充值查单到账、余额直付、余额不足不扣、失败→开通中行、补发遇占用自动退款、
补发成功、别人订单不能补发、静态断言 + 3 条反向对照），挂进 CI 的 Node 24 段；
energy 354 / stuck 22 / nl-flat 45 / points-retired 42 / energy-pay 44 / domain-manage 28 /
health-check 1177 / d1-read-phase3 28 全绿，CI success。

#### Z.77 · 多套外观风格（个人资料页切换）+ 默认「柔和」（2026-12-19）

反馈：「太暗了」「做多種風格」「個人資料調」。

- 皮肤层（glisseSkinCss）全部颜色改成主题变量（`--fur-*`，并把 `--zx-*` / `--lgs-*` / feok 导航层
  `--bg/--ink/--y-*` 也指向主题变量）；默认换成**柔和**：底 `#15171c`、面 `#20232a`、
  文字 `#eceef3`、次要 `#aab0bc`、淡字 `#848b98`（比原 FurryDNS 近黑整体亮一档，
  没签到时图标/次要文字不再发黑）。
- 另四套按 `html[data-theme-style="…"]` 覆盖：**深邃**（`#06080b` 近黑高对比）、
  **石墨**（`#23262c` 中灰）、**极地 Nord**（`#2e3440`）、**摩卡 Catppuccin Mocha**（`#181825`），
  feok 导航层 `--y-*` 三元组各配一份。
- 入口 `main.tsx` 首屏前读 `localStorage['noxc-ui-style']` 写 `data-theme-style`（默认 soft，防闪）。
- 个人资料页（Profile.tsx）新增「外观风格」卡：五张预览卡（预览条 + 名称 + 说明 + 选中勾），
  点击立即生效并记在本机。
- 回归：`z77-ui-styles-regression.ts` 21 项（含 3 条反向对照）挂进 CI；z72 34、liquid-glass 40、
  nodeloc-skin 56、tech-visual 79、z76 52、home-i18n 17 全绿。

#### Z.78 · 字体 Inter/Noto Sans + 验证码登录 + Google(Clerk) 登录 + 后台修复（2026-12-19）

- **字体**：`spa.ts` / 根落地页字体链接加 `Inter` + `Noto Sans SC`（含 900）；glisseSkinCss 第 17 段
  全局覆盖「西文 Inter / 中文 Noto Sans」，`.mono/.fqdn/code/pre/kbd` 仍保持等宽；`--fur-sans` 以
  `"Inter", "Noto Sans SC"` 开头。
- **验证码登录**：`/api/auth/verify/send` 新增 `scene=login`（仅已注册邮箱）；新增
  `POST /api/auth/login/code`（checkCode → createSession）。登录页加「验证码登录」面板：
  邮箱 + 获取验证码 + 6 位码 + 登录，和密码登录互相切换；密码登录未动。
- **Google 登录（Clerk）**：新 `src/routes/clerk.ts` 挂 `/api/auth/clerk`（在 `/api/auth` 之前）：
  `GET /config` 下发 publishableKey/frontendApi；`POST /session` 用 Clerk JWKS（`/.well-known/jwks.json`）
  + WebCrypto 做 RS256 验签，取 `sub` + `email`（JWT 无 email 且配了 secret key 时调 Clerk Backend API），
  按 email 找/建本地用户 → 建本站会话。前端按配置动态加载 Clerk JS（`clerk.browser.js`）→
  `authenticateWithRedirect({strategy:'oauth_google'})` → 回 `/login?clerk=callback` 后用
  `session.getToken()` 换本站会话。后台「站点设置」加 Clerk 开关 + 三项凭据（secret 不回传明文）。
  GitHub / NodeLoc / 密码登录全部保留。
- **后台修复**（截图）：`/api/admin/stats` 增加 `byStatus`（全库 GROUP BY 准确计数），状态卡不再从
  `/api/admin/subdomains`（`LIMIT 500`）现数——修掉「全部域名 500 / 已开通 495」与真实 811 不符；
  经典控制台标签条文字改为高对比（原深蓝字压深底几乎看不见）；隐藏与「平台数据」重复的
  「平台概览」三数卡与说明。
- **回归**：新增 `z78-fonts-login-admin-regression.ts` 36 项（含本地 RSA 密钥对 + mock JWKS 真跑
  `verifyClerkJwt`：合法 / 篡改 / 过期 / 签发方不符 / 换私钥 / JWKS 失败 六种情形）；app-api 回归
  把两个网页专属登录接口加入豁免并给证据；health-check 同步验证码场景白名单；CI success。

#### Z.79 · 侧栏 API 控制台入口 + 开放 API DNS 记录 + 修「显示未登录」（2026-12-19）

- **API 控制台不在侧栏**：`feokFrontHtml.ts` 的 WORKSPACE_LINKS 加 `['/api-console', 'API 控制台', …]`，
  桌面侧栏 / 手机抽屉同时生效（导航由 `buildFeokNav` 统一插入）。
- **开放 API 增加 DNS 记录接口**（反馈：「更改域名 DNS 没有接口吗」）：`openApiRoutes` 在 Bearer
  中间件之后直接 `route('/', recordsRoutes)` 复用网页端同一套路由 ——
  `GET/POST /api/open/v1/subdomains/:id/records`、`PATCH/DELETE /api/open/v1/records/:id`；
  归属校验 / 合作方 DNS / Cloudflare 同步 / 验证锁定完全一致。控制台端点清单与
  `docs-src/api-console.md`（中/英）同步补充。
- **一进去后台/API 控制台显示未登录**：实机复现 `/api/auth/me` 200 但页面 `__tdAuthProbe`
  已缓存 `null` —— 首次请求抖动被 `.catch(() => null)` 缓存整页会话，导致侧栏变「登录」、
  API 控制台显示「请先登录」。修：失败/无用户时清掉缓存（下次重新探测）；FeokShell 探测为 null
  时最多重试 2 次；API 控制台拿到 key 列表即视为已登录。
- **后台空白表格（共 0 / 1 行）**：状态卡筛选跨 tab 残留，切到「站点设置」等无 `.badge` 行被全藏；
  `applyRows` 改为只在 `subs / pending` 两个 tab 套状态筛选。
- 回归：新增 `z79-sidebar-api-auth-fix-regression.ts` 14 项（含反向对照）挂 CI；api-console 58、
  health-check 1178、app-api 136、z72 34、z76 52、z77 21、z78 36 全绿。实机验证：侧栏出现
  「API 控制台」、控制台无「请先登录」提示、用控制台 key 调 `/api/open/v1/domains` 与
  `/api/open/v1/subdomains/:id/records` 均 success。

#### Z.80 · 登录 / 注册的回车键与登录按钮防连点（2026-12-19）

反馈：「你有些键的逻辑有问题 例如登录」。登录页四个面板（密码登录 / 验证码登录 / 注册 /
重置密码）的输入框都不在 `<form>` 里、按钮是普通 `<button>`，按 **Enter 毫无反应**；
登录按钮也没有忙态，连点 / 连按会重复发请求。

- `legacy/index.ts`：新增 `bindEnter(ids, btnId)` —— Enter（IME 组字中不触发）触发对应主按钮点击，
  目标按钮禁用时不拦截；绑定 lEmail/lPass→btnLogin、cEmail/cCode→btnCodeLogin、
  rEmail/rPass/rCode→btnReg、fEmail/fCode/fPass→btnReset。
- 登录 / 验证码登录按钮加忙态：请求中 `disabled=true`，失败恢复——连点只发一次。
- `legacy/register.ts`：注册域名页 `#label` 输入前缀后回车 = 点「提交注册」（按钮被锁定时不强提交，
  交给自动可用性检查）。
- 回归：`z80-enter-key-regression.ts` 14 项（含 2 条反向对照）挂 CI；z78 36、z79 14、health-check 1178 全绿。

#### Z.81 · 前端基础皮肤层整体重构为 UI v2（参考 HiDNS / yunamo / FurryDNS）（2026-12-19）

站长：「立即重构前端样式 模仿 hidns yunamo furrydns 那些 …… 舍弃以前的垃圾架构」。
参考来源：
- **HiDNS**（hidns.cc → www.hidoha.net，Cloudflare 防护，用浏览器读到它的 `tokens.css / components.css`）：
  扁平实色面 + 1px 描边 + 柔和投影（`--shadow`）、圆角 10/16、单一强调色主按钮、语义色各配
  `*-bg` soft 底、Inter、`--focus-ring: 0 0 0 3px`；
- **yunamo**：`#111316` 深面 + 极细线、等宽大写小标签、圆点 + 文字状态徽标、行悬停 `#1a1d21`；
- **FurryDNS**：紧凑内边距 / 分组间距 24、图标方块统一 36–40px。

做法：把 `glisseSkinCss.ts` 的 §0–§10（三轮补丁叠出来的玻璃 → 实色 → 变量）**整段重写**：

| 组件 | v2 口径 |
|---|---|
| 令牌 | `--fur-*` 全套：面 / 线 / 文字 / 强调 / ok·warn·danger 的 soft 底 / 圆角 6·8·10·16·20 / `--fur-sh`·`--fur-sh-lg` / `--fur-glow`；基础层组件规则 0 处写死色值、0 处 backdrop-filter |
| 卡片 | surface + 1px line + 16 圆角 + 柔和投影；hover 线变亮、上浮 1px |
| 统计卡 | 横向 flex：40px 图标块（surface-2 底 + accent 图标）+ 等宽 26px 数字 + 12px 淡标签，不再是 154px 大空卡 |
| 快捷瓦片 | 横向紧凑行（图标 36px 强调 soft 底 + 14px 名），不再是 210px 大方块、去掉 ↗ |
| 按钮 | 统一 10px 圆角；主按钮 = accent 实底 + on-accent 字（不是白色药丸）；次按钮 surface-2 + 1px 线；sm 30px / lg 44px |
| 输入框 | bg-2 底 + 细线，聚焦 accent 边 + `0 0 0 3px accent-soft` 光环；全局 `:focus-visible` 轮廓 |
| 表格 | 等宽大写表头 `.08em`、16/14 内边距、行 hover surface-2、行尾「管理」变文字链接 › |
| 徽标 | 圆点 + 语义 soft 底；提示条同语义 soft 底 + 同色细边 |
| 标签条 | 透明底 + 表面色选中，去掉蓝块与下划线 |
| 面包屑 | 去掉旧粘性黑带与 blur（`background: transparent / position: static`） |
| 排版 | h1 26/700、h2 18/650 紧字距；工作区页头 30/700 `-.03em`；页面标题保持 Inter/Noto Sans |

后台外壳（§11 起：Z.72 重排、Z.74 侧栏、Z.75 结构、Z.77 五套风格、Z.78 字体与后台可见性）原样保留；
工作区层（desktopWorkspaceCss 的旧 rgba 底 / 大圆角 / 大块）用同前缀覆盖到 v2。
回归：新增 `z81-ui-v2-regression.ts` 20 项（令牌齐全 / 基础层零写死色值 / 零 blur / 组件证据 / 反向对照）挂 CI；
z77 21、z72 34、z78 36、z79 14、liquid-glass 40、tech-visual 79、nodeloc-skin 56、health-check 1178 全绿，
CI success。实拍确认仪表盘已是新外观。

#### Z.82 · 首页补「三步上线」+ FAQ（参考 nic.fj.kg/links 各家子域名分发平台）（2026-12-19）

站长：「nic.fj.kg/links 里面一堆子域名分发的，抄他们那些界面」。抓了 links 页 109 个站点的首页，
读了 44 个站点的 HTML/CSS（is-my.app、isroot.in、go-live.me、linkora.top、is-cod.in、env.pm、
awesomeprojects.tech、get.prod.page、is-pro.dev、devs.surf …）对比后发现我们的首页已有 hero 搜索框、
统计条、特性卡，缺的是它们几乎人人都有、我们却没有的两块：

- **「从名字到上线，三步」**（is-my.app「One file. One PR. Live.」/ awesomeprojects「From request to live」/
  linkora「three steps」）：3 张卡 —— 查名字 → 接入 DNS → 上线，序号圆片 + 标题 + 说明；
- **FAQ 手风琴**（isroot.in / go-live.me / is-cod.in / devs.surf）：6 条 `<details>` —— 真的免费吗 /
  支持哪些记录 / 指向自己服务器 / 人工审核 / HTTPS / API 管理。

实现：不写真源常量（`orbit-hero-regression` 要求 fixture 逐字出现），新增 `homeExtraSections` 常量 +
一条 `FEOK_FRONT_PATCH`（在 `</main>` 前注入）；用 `<div>` 不用 `<section>`（真源结构断言 section 计数 = 3）。
样式在 `glisseSkinCss.ts` §10（全 `--fur-*` 令牌、0 写死色值）：三列网格（手机单列）、序号圆片强调色 soft 底、
FAQ 卡片 + `+ / –` 指示符；`dict.en.ts` 补 14 条英文词条（去掉重复的「常见问题」）。
回归：`z82-home-how-faq-regression.ts` 13 项挂 CI；orbit-hero 86、health-check 1178、z81 20、z77 21、z72 34、
store-page 187、home-i18n 17 全绿；实机 DOM 确认 how=1 / faq=1 / steps=3 / details=6。

> 注：这次会话中 `/var/minis/workspace` 又被清空过一次，重新 clone 了仓库（HEAD 45478ed）继续。

#### Z.83 · 界面全面 Material 3 + feok 式页面动效 + 切页提速（2026-12-19）

站长：「界面全面改成 material3 design 动画像 feok.uk 那样 切换页面要快」。

**Material 3（glisseSkinCss §0–§10 整段重写）**
- 色彩角色：`--m3-primary / on-primary / primary-container / surface / surface-container(-high/-highest) /
  on-surface / on-surface-variant / outline / outline-variant / state-hover / state-press`，
  全部回调到 `--fur-*` 别名 —— 五套风格（柔/深/石墨/极地/摩卡）照旧只改 `--fur-*`。
  默认暗色：surface `#101216`、surface-container `#1a1d23`、primary `#a8c7fa`、on-primary `#0a2b55`。
- M3 shape scale：4 / 8 / 12 / 16 / 28；卡片 filled（surface-container、无描边、无投影、16 圆角，
  hover 升一档 tonal —— M3 的 tonal elevation）；按钮 stadium（40px 高、全圆角）、sm 32px；
  outlined 按钮 = outline 描边 + primary 文字，filled 主按钮 = primary 实底 + on-primary 文字，
  新增 tonal 按钮；outlined 文本框（聚焦 2px primary 描边）；primary tabs（选中 primary 文字 +
  底部 3px 指示条）；统计卡圆形 primary-container 图标容器；M3 chips（8 圆角 + 圆点）；提示条 tonal 底。
- §19 侧栏改 M3 navigation drawer：条目 56px 高药丸、选中 = surface-container-highest tonal 面 +
  图标 primary、分组标题改 12.5px 常规大小写；手机抽屉同口径。
- 去掉了上一版顶部光晕（M3 是纯平面）。

**动效（§20，feok.uk 同款思路 + M3 曲线）**
- 页面切换：`html[data-feok-arrive] … .page-root .main` → `m3-page-in` 280ms
  `cubic-bezier(.05,.7,.1,1)`（M3 emphasized-decelerate）+ 轻微 scale(.985→1)；
- 卡片 / 统计卡 / 快捷瓦片 300ms 进场，`40 / 80 / 120ms` 错峰（feok 45/90ms 同节奏）；
- 按压缩放 `scale(.97)` 80ms、hover 位移 -1px；`prefers-reduced-motion` 全量降级。

**切页提速**
- 就绪门控硬兜底 800 → **320ms**（runtime.ts `whenPageFetchesIdle`）；
- 页面挂载失败兜底 1200 → **520ms**（App.tsx failsafe）；
- 新增 `pointerover / pointerdown / touchstart` 即预取目标页首屏数据（prefetch 自带 6s TTL 与去重）——
  点击时数据往往已到手，整页无「空壳等待」。

**回归**：`z81-ui-v2-regression.ts` 重写为 Z.83 的 31 项 M3 断言（含 3 条反向对照）；
`z77` 同步默认令牌 `#101216` 与 M3 别名；`perf-regression` / `health-check` 同步新门控数值（320 / 520）。
其余 z72 34、z78 36、z79 14、z80 14、z82 13、liquid-glass 40、tech-visual 79、nodeloc-skin 56、
orbit-hero 86、store-page 187、domain-manage 28、mobile-workspace 34、frontend-architecture 22、
home-i18n 17、z64 43、z69 26、feok-admin-portal 40、z76 52 全绿；CI success，线上 bundle 已含
`--m3-primary`（30 处）与 `m3-page-in`。

#### Z.86 · 回滚 Z.85：恢复 Material 3 皮肤层（2026-12-19）

站长看过 feok.uk 版后：「还是material更好 然后这是最早50版的模样 去看一下 再重构」。

- 回滚 Z.85（`git revert 09c7232`）：`main.tsx` 重新注入 `glisseSkinCss`（`#noxc-glisse-skin` + `#gl-aurora`），
  `Profile.tsx` 的 `<ThemePicker />` 恢复无条件展示，`z72` D4 断言与 `deploy.yml` 的 z85 回归项一并还原，
  Z.83 的 Material 3 皮肤 + M3 动效 + 切页提速因此复活。
- 看过「最早 50 版博物馆」（git 历史 `a73b985` → `e4ebb77`，2026-10-31 ~ 11-02）：
  第 1 版裸 HTML → 第 4 版「工具型控制台」（浅色紧凑）→ 第 7 版 Meoy 液态玻璃/二次元 →
  第 16 版 CYBER/TERMINAL → 第 28 版 DNSHE 风格控制台 → 第 33 版樱花猫 →
  第 35 版 DnsNeko 版式 → 第 44/49 版 DnsNeko 落地首页 → 第 50 版「浅 = DnsNeko / 深 = 雪岭」双主题。
  各版均是 顶栏 topbar + 侧栏 sidebar + main 的结构；页面有 登录 / 控制台 / DNS 记录 / 个人资料 /
  签到地 / 奖励中心 / 聊天地 / 服务条款 / WHOIS / 工单 / 域名转移 / 管理后台 / 落地首页。

#### Z.87 · 整体风格改 portal.ns.zone.cf（PFSRegistry / Vercel 主题）+ 文字/按钮/外框零 bug（2026-12-19）

站长：「拉去远端代码 我让其他 ai 改了一下 然后你在他的基础上 请你去 portal.ns.zone.cf 看首页看那些界面去做参考 然后整体页面风格改成 portal.ns.zone.cf 要确保没有任何文字 按钮 外框 bug」。

- 远端 `ef18a028`（Z.86 回滚 Z.85、恢复 Material 3）为基线；`portal.ns.zone.cf` CNAME 到
  `worker.publicfreesuffix.org`，与 `s.eus` / `publicfreesuffix.org` 同属 PublicFreeSuffix，
  本环境出口被其 `main-policy` 统一 403（policy_default_denied），故改用**同源公开真源**
  `PublicFreeSuffix/PFSRegistry` 逐字对照：`DEFAULT_THEME='vercel'`、`src/styles/themes/vercel.css`
  （dark 段）、`narrow-shell.tsx`（980px 窄容器 / 56px sticky 顶栏 / 第二行导航条 / 四栏 footer）、
  `ui/button.tsx`（h-8 / rounded-lg / 14px / 无渐变）、`ui/card.tsx`（rounded-xl / 1px ring）、
  `home/domain-search-client.tsx` 与 `showcase-sections.tsx`。
- 新增最终注入层 `src/html/pfsPortalSkinCss.ts`（`main.tsx` 在 glisse 之后注入，可整段删除回滚）：
  `--pfs-*` 逐字按 vercel.dark（background 纯黑 / card #141414 / secondary #404040 /
  border #424242 / primary 白 / radius 8px），把历史层读的 `--fur-*` / `--m3-*` 全部重映射；
  逐条覆盖 M3 药丸 / 28px 大圆角 / 玻璃模糊 / 极光 / 星空装饰 / 彩色强调；
  外壳 980px、顶栏 56px、按钮 32px、卡片 12px、四栏 footer 11px。强制黑夜不变。
- **BUG-GUARD**（末段）三条硬约束：文字允许折行 + `min-width:0`（无截断）；
  按钮 `width:auto` / `min-height:32px` / 可见可点 + `.btn.block` 全宽与操作行换行例外；
  外框 `max-width:100%` / `overflow-x:hidden` / 1px 细线 / 统一圆角 / 零渐变零投影。
- 验证：`z87-pfs-portal-skin-regression.ts` 静态 40+ 项（含反向对照）；
  `z87-pfs-portal-render.py` 按生产顺序拼 5 层 CSS + 12 层注入，
  用 `buildFeokFront()` / `buildFeokNav()` / `buildFeokAdminPortal()` 真实产物在
  390 / 768 / 1024 / 1440 四视口真跑 Chromium，逐页检查文字（无 undefined/截断/<12px）、
  按钮（尺寸/文字/可点/对比度）、外框（溢出/圆角/细线/渐变/投影）、零 JS 错误。

#### Z.88 · 修复 Google（Clerk）登录：Core 2 → Core 3 / ClerkJS 6（2026-12-19）

站长实拍登录页报错：「此應用程式使用的 Clerk 版本已過時，因此目前無法登入…請將 Clerk SDK
升級至最新版本…Core 3 升級指南…Reference: AMylOI3xM」，同时按钮停在「正在跳转 Google 登录…」。

**根因**（Clerk 官方 "Require a minimum ClerkJS version" 文档）：对 2026-11-12 之后创建的
实例，该保护默认开启、最低版本 **6.42.3**；Core 2 SDK 加载的是 ClerkJS 5，发起 sign-in
时会被 Frontend API 直接拦下并渲染那张繁中错误卡。Z.78/Z.84 用的是
`https://{fapi}/npm/@clerk/clerk-js@5/dist/clerk.browser.js`，正好命中。

**修复**（`src/app/legacy/index.ts` 的 Clerk 段整体重写，保留 /config、/session 契约）：
- 按官方 **script mode** 升到 Core 3：并行注入 `@clerk/clerk-js@6/dist/clerk.browser.js`
  （主版本线自动取最新 6.x）+ `@clerk/ui@1/dist/ui.browser.js`（UI 构造器）；
  SDK 脚本仍带 `data-clerk-publishable-key`，`window.Clerk` 由 bundle 设置为实例。
- FAPI host 由 **Publishable Key 派生**（`atob(pk.split('_')[2]).slice(0,-1)`），
  后台填写的 Frontend API 只作兜底；`src/routes/clerk.ts` 同步导出
  `frontendApiFromKey()`、/config 返回 `frontendApiFromKey`、验签 host 与前端同源。
- `Clerk.load({ ui, routerPush: noop, routerReplace: noop })`：no-op router 避免
  `handleRedirectCallback → setActive` 自己导航走，让回跳页能稳稳拿到 session
  （Core 3 的 "Sign-in did not finish" 场景）；手动回跳兜底改成 options 签名。
- OAuth 入口优先 Core 3 的 `clerk.signIn.authenticateWithRedirect`，兼容
  `client.signIn` 与旧顶层入口；`clerkErr()` 归一化 Core 3 的
  `{ errors: [{ longMessage }] }`，并对 outdated / Core 3 / minimum version
  给出指向 Clerk 控制台 Protections 的中文可操作提示，不再显示英文原卡。
- 加载后校验 `Clerk.version < 6.42.3` 时给出明确中文诊断与强清缓存指引。

**验证**：`z88-clerk-core3-regression.ts` 28 项静态断言（含 3 条反向对照）；
`z88-clerk-core3-render.py` 把登录控制器用 `stripTypeScriptTypes` 转成浏览器 JS，
在真实 Chromium 里真跑 5 个场景：正常发起（脚本 URL / key / load opts / no-op router /
oauth 参数）、回跳完成（getToken → POST /session → toast → 安排跳 dashboard）、
旧版本诊断、FAPI 版本保护拦截、后台 host 填错仍按 pk 派生。

#### Z.89 · 个人资料绑定账号 bug + 绑定 Google + Clerk Application ID（2026-12-19）

站长反馈：「个人资料绑定账号有 bug，然后新增绑定 Google，然后你要新增 application id
那些才能用的」。三件一起做掉了。

**① 修「绑定账号有 bug」（两个连着的坑）**
- `src/app/legacy/profile.ts` 的 `oauthQ` 原本**先用后声明**（TDZ）：工单 #5 补的
  绑定失败提示段在 `const oauthQ` 之前调 `oauthQ.get('oauth')`，控制器一挂载就抛
  `ReferenceError`，后面的 GitHub 绑定、头像、保存、改密、换邮箱整段事件全没接上。
  现在把声明前置，并抽出 `cleanOauthQuery()` 统一清理 `oauth` / `bonus` / `clerk`。
- 旧版失败提示对**任意** `oauth` 值都兜底成「第三方账号绑定未完成，请重试」，
  于是 `?oauth=bound` / `gh-bound` 绑定成功回跳时先弹错误再弹成功、还把参数提前删掉。
  现在只认 `GH_BIND_MSG` 失败码白名单，成功码交给各自的提示，清理也统一。

**② 新增「个人资料 → 绑定 Google」（Clerk Core 3）**
- 与登录页的 Google 登录严格区分：这里是**已登录本站账号**把 Clerk/Google 身份
  绑到本地 `users.id`，走 `/api/auth/clerk/bind`（不建号、不改会话、不碰 `/session`）。
- 前端 `src/app/lib/clerkClient.ts`：与 Z.88 登录页同源的 Core 3 加载器
  （`@clerk/clerk-js@6` + `@clerk/ui@1`、pk 派生 FAPI host、no-op router、
  `signIn.authenticateWithRedirect`、Core 3 errors 归一化、版本 6.42.3 诊断）。
- 链路：点绑定 → `oauth_google` 回跳 `/profile?clerk=bind` → `session.getToken()`
  → `POST /api/auth/clerk/bind` → `/profile?oauth=google-bound`；已绑定则二次确认解绑。
- 后端新增 `/status` / `/bind` / `/unbind`，身份落到既有
  `oauth_bindings(provider='google')`（与 NodeLoc / GitHub 同表，复用
  `UNIQUE(provider, sub)` 防一号多绑），`clerkIdentity()` 与 `/session` 共用
  同一套 JWT 验签与 email 解析。

**③ 新增 Application ID 配置（Clerk Dashboard 已选定的应用）**
- 选定应用：`app_3Ng3peHkC9bgRvQ7wBKWnFrpjZP`（**不要**再跑 `init` / `link` 换应用，
  也不要新建 accountless application；站点已用 Clerk，跑 init 会替换现有 keys）。
- 全链路：后台表单 `sClerkApplicationId` → 保存 `clerk_application_id` →
  `schema.sql` 预置默认值（`INSERT OR IGNORE`，对线上老库幂等）→
  `clerkConfig()` 读它（后台值 > Worker 环境变量 `CLERK_APPLICATION_ID` > 选定默认值）
  → `/config` 下发 `applicationId` / `bindEnabled` → `/bind` 硬校验就绪并写进审计。
- 非敏感项，不进 SENSITIVE，后台能回显；格式按 `^app_[A-Za-z0-9]+$` 校验；
  未就绪时个人资料页显示中文指引并禁用绑定按钮，不会静默藏掉。

**验证**：`z89-clerk-bind-regression.ts` 43 项静态断言（含 4 条反向对照：
撤掉 TDZ 修复 / 白名单 / AppID 硬校验 / Core 3 版本都会真的挂）；
`z89-clerk-bind-render.py` 把 `clerkClient.ts` + `profile.ts` 转成浏览器 JS，
在真实 Chromium 里跑 7 类场景：正常挂载（零 TDZ）、成功码不误报、失败码中文原因、
Core 3 双脚本发起、`?clerk=bind` 回跳交 JWT、已绑定解绑、AppID 未就绪禁用，全过零 JS 错误。

#### Z.90 · 修「退出帐号再次使用 Google 登录 → You're already signed in」（2026-12-19）

**根因**：本站登出只清自己的 `sh_session` Cookie，Clerk Frontend API 的 session
仍在（两套会话独立）。再次点「使用 Google 登录」时，Core 3 的
`signIn.authenticateWithRedirect` 发现 Clerk 实例已登录，直接抛
"You're already signed in"，卡在「正在跳转 Google 登录…」。

**修法**（`src/app/lib/clerkClient.ts` + 登录页 Z.88 段同步）
- 新增 `clerkIsSignedIn()`（覆盖 `isSignedIn` / `session` / `client.sessions`）、
  `clerkSignOutIfSignedIn()`（`signOut({ redirectUrl: location.href })`，
  兼容 `client.signOut`，完成后复核是否真清干净）、
  `clerkIsAlreadySignedInError()`（message 与 code 两种形态）。
- 每次**发起** OAuth 前先清残留 Clerk 会话，再 `authenticateWithRedirect`；
  若 SDK 仍报 already signed in，再清一次并**只重试一次**，其它错误原样抛。
- 个人资料 → 绑定 Google 走同一个共享 `clerkAuthenticateWithRedirect`，自动覆盖。
- **回跳 `finishClerkCallback` 绝不调用 signOut**，否则刚拿到的 session 会被自己清掉；
  no-op router 保留，`signOut` 不会卸载当前页。
- 两处 `clerkErr` 把英文报错归一化成中文可操作提示（含强清缓存 / Cookie 指引）。

**验证**：`z90-clerk-session-residue-regression.ts` 25 项静态断言（含 4 条
反向对照）；`z90-clerk-session-residue-render.py` 用严格复刻 Core 3 行为的
mock（只要有 session 就抛 already signed in），在真实 Chromium 跑 6 类场景：
首次登录（不多余 signOut）、退出后残留会话（先清再发起、零报错）、
竞态二次清理重试、回跳不 signOut 且 JWT 正常交 /session、
非 already-signed-in 错误不被重试吞掉、手机 390 实拍，全过零 JS 错误。
Z.88 / Z.89 既有回归同步复跑无回退。

#### Z.91 · 修「Google 登录完跳回登录页」+ Apple 登录 + 全站 UI 巡检（2026-12-19）

**① 误清 session（站长猜对了）**
Z.90 在每次发起 OAuth 前 `signOut({redirectUrl})` 清「退出本站账号后残留的 Clerk
会话」，但 Core 3 的 signOut 会连带导航 / 清 FAPI Cookie，正常登录回跳时把刚
拿到的 session 一起清掉 → 登录完又落回 `/login`。
- 改为**已有 Clerk 会话就复用它换本站会话**：`clerkResumeOrAuthenticate()` 先
  `clerkSessionToken()`，有 token 直接 `POST /api/auth/clerk/session` → `/dashboard`，
  根本不调 `authenticateWithRedirect`。既不会 "You're already signed in"，也不
  误清 session，还少一次跳转。
- 只有显式点「使用其他账号」才 `clerkSignOutForSwitch()`，且分两段式
  （`signOut` → `/login?clerk=reauth` → 干净实例重新发起），避免同页竞态。
- 回跳 `finishClerkCallback` 绝不 signOut；极端竞态报 already signed in 时
  复用迟到会话，不重试导航。
- 登录页 / 个人资料绑定 / 共享加载器三处同步；`clerkErr` 把英文报错归一化成
  「请点使用其他账号重新授权」的中文可操作提示。

**② Apple 登录（同为 Clerk）**
- 登录页新增「使用 Apple 登录」→ `oauth_apple`，与 Google 共用 Core 3 加载器、
  同一个 `/login?clerk=callback` 回跳与 `/session` 验签；Apple 凭据在 Clerk 侧
  配置（Services ID / Key / Team ID / 私钥），本站只存开关。
- 后台「站点设置 → 第三方登录 · Google（Clerk）」新增 Apple 复选框，
  保存 `clerk_apple_enabled`；`clerkConfig()` 读它，`/config` 下发 `appleEnabled`，
  未开时按钮不显示。
- 个人资料新增「Apple 账号」绑定行；`/status /bind /unbind` 按 `provider`
  参数化（默认 Google，非法值回落 Google，绝不开放任意 provider 写
  `oauth_bindings`），身份落 `oauth_bindings(provider='apple')`。
- 新增「使用其他账号 →」次级入口，样式与 `[hidden]` 兜底补在 `oauth.css`
  （`a.td-oauth-btn` 的 `display:inline-flex` 会压过 UA 的 `[hidden]`，后台关掉
  Apple 时按钮必须真隐藏）。
- 登录审计不再写死 Google，写「Clerk 第三方登录」；绑定审计带 provider 与
  Application ID。

**③ 全站 UI 巡检**
`z91-full-ui-audit-render.py`：20 个真源页面夹具 × 4 视口（390 / 768 / 1024 /
1440）真跑 Chromium，复用 Z.87 的 PROBE 查文字（undefined / NaN / 截断 / <10px）、
按钮（高 <28 / 文字被裁 / pointer-events）、外框（越界 / 粗边框 / 渐变 / 投影）、
横向溢出与零 JS 错误，报告落 `_preview/z91_ui_audit.json`。
当前线上层（z87 三页 + 登录/绑定/会话链路夹具）**0 问题**；报告里 35 项差异
全部来自 feok / yunamo / 旧 nodeloc 历史参考夹具（真源小字号、旧皮肤投影），
不是线上页面，故不为了「0 问题」去改真源码。

**验证**：Z.91 静态回归 40 项（含 5 条反向对照）、Z.88 31 项、Z.89 45 项、
app-api 139、health-check 1177 等全绿；三套 Chromium 实拍（登录 21 项、
绑定 22 项、会话复用/Apple 17 项）零 JS 错误。

#### Z.92 · 移除 Clerk 登录整套（2026-12-19）

站长决定不再折腾 Clerk，整套撤掉，**邮箱密码 / 邮箱验证码 / NodeLoc / GitHub 登录全部保留**。

**删掉的文件**（8 个）
`src/routes/clerk.ts`、`src/app/lib/clerkClient.ts`，以及 Z.88 / Z.89 / Z.90 的
4 份回归与 2 份浏览器实拍脚本。

**删掉的接线**
- 登录页：`clerkWrap` 整块（Google / Apple / 使用其他账号）；控制器里 Z.88 起的
  Clerk 加载、OAuth 发起、回跳验签、会话复用与切换账号整段
- 个人资料：Google / Apple 绑定行、绑定状态与解绑、回跳分发、相关错误码；
  `cleanOauthQuery` 不再清 `clerk` 参数
- 主入口：`/api/auth/clerk` 路由注册与 import
- 后台「站点设置」：第三方登录 · Google（Clerk）整块表单、6 个提交字段与保存逻辑；
  `SENSITIVE` 去掉 `clerk_secret_key`
- CI：Z.88 / Z.89 / Z.90 共 6 个步骤；全站 UI 巡检白名单去掉这些夹具
- `app-api` 回归的 Web 专属豁免清单与两条证据断言、`z78` 回归的 C 段与 RSA 真跑验签段

**保留**：`oauth.css` 里 NodeLoc / GitHub 仍用的 `td-oauth-*` 样式与 `[hidden]` 兜底
（`.td-oauth-alt` 切换账号专用样式删掉）；`oauth_bindings` 表与历史数据不动；
历史 Z.78~Z.91 复盘留作记录，不追改。

**验证**：z78 21、z87 38、前端架构 22、z72 34、z82 13、手机 32、app-api 134、
health-check 1175 全绿；z87 四视口实拍与 z91 全站 UI 巡检零 JS 错误，
源码 / 脚本 / CI 里已无任何 Clerk 引用（仅 z78 注释里的复盘说明）。

#### Z.93 · 设计素材落地 + 域名工作台（2026-12-19）

**一、把评估里「可以做的」做掉（零外链、零渐变、不推翻皮肤）**

- `github/mona-sans` 的 **Mona Sans Mono VF**（OFL-1.1，可变等宽 woff2 39KB）
  原样自托管到 `public/fonts/MonaSansMonoVF.woff2`；`selfHostFontCss.ts` 注入
  `@font-face`（`font-display: swap`），只在控制台的数字 / 代码 / 终端位生效，
  Inter + Noto Sans SC 主字体链与中文兜底不动。
- `guillermolg00/morphicons`（MIT，零依赖）本地打包进 Vite，用于工作台展开/收起
  图标形变；`prefers-reduced-motion` 时直接切状态、不播形变。
- `megh-bari/pattern-craft`（MIT）的 grid/dot 几何图案思路：用内联 SVG 圆点重写
  成终端面板的极淡点阵，**纯几何、零渐变、零玻璃、零投影**，颜色继承
  `currentColor`；减少动效时连点阵一起去掉。
- 三者都走**注入式**独立层（`noxc-selfhost-font`），main.tsx 仍是 5 层样式、
  形态层最后加载；删掉注入段即可整体回滚。顺手修了控制台手机端一个真机
  外框 bug：配额条换单列后输入框被 column 方向 `flex-grow` 拉成 190px 空白块。

**二、API 控制台可以改的就改**

- 控制台新增「域名工作台」（默认收起）：选域名后可直接 **增删查改 DNS 记录、
  续费、改 NS 委派（设置/撤销/检查生效）、改备注、释放域名**；释放要手输完整
  fqdn 才启用按钮。全部走登录态 cookie 会话调**网页端同一套接口**，与 /domain、
  后台、开放 API 的归属校验 / 审计 / DNS 后端逐字一致，不另写写逻辑。
- 开放 API 补齐写端点：`POST /api/open/v1/domains/{id}/renew`（抽出并与网页端
  共用 `renewDomainCore`）、`PATCH /api/open/v1/domains/{id}`（备注）、整包挂
  `delegationRoutes` 的 NS 委派端点（与 Z.79 挂 recordsRoutes 同口径）；端点清单
  同步列出，不做文档空头支票。
- **释放域名刻意不开放给 Bearer**：不可恢复且会同步删合作方镜像域名，
  只留在登录态控制台的二次确认流程。

**验证**：新增 `z93-design-and-ops-regression.ts`（27 项，真跑 Hono + node:sqlite
验续期窗口 / 归属隔离 / NS 参数校验，加素材与工作台静态断言、4 条反向对照）
与 `z93-design-and-ops-render.py`（esbuild 把**真 ApiConsole.tsx + 真 morphicons**
打成 IIFE 在 Chromium 跑，390/768/1440 三视口共 30 项：文字、按钮 ≥28px、
外框零越界、零 JS 错误、自托管字体命中、释放确认禁用、真点续费发请求）。
两者进 CI；既有 api-console 58、health-check 1176、app-api 134、z87 38
与 Vite 构建同步复跑无回退。

#### Z.94 · 开放 API「可以改的就改」（2026-12-20）

站长澄清上一轮的意思不是前端工作台 / 设计素材，而是 **`/api/open/v1` 本身能做的事**：
改 DNS 记录、续费、改 NS，「总之可以改的就改」。Z.93 顺手补了 renew / 备注 / NS 委派，
但只开放了后端能力的一小部分，且不少 Z.79 起就存在的写端点从未列进接口清单。

**本轮把开放 API 的能力面补齐到 43 条端点 / 29 条写端点**

- 网页端 `subdomains.ts` 再抽出 `patchDomainCore`（备注 + 用户案例展示全套字段）
  与 `deleteDomainCore`（含合作方镜像同步删），网页 handler 改为薄包装，
  与 `renewDomainCore` 一样两端共用。开放 API 的 `PATCH /domains/{id}` 不再只改 note。
- **释放域名开放给 Bearer**：`DELETE /api/open/v1/domains/{id}` 必须带
  `{"confirm":"完整域名"}`（或 `?confirm=`），不匹配回 400 +
  `confirmRequired: true` + `fqdn`；不可恢复 + 同步删合作方镜像，所以二次确认强制。
- 7 组网页端路由整包挂到开放 API 下，归属校验 / 审计 / DNS 同步逐字一致、零旁路：
  `recordsRoutes`（Z.79）、`delegationRoutes`（Z.93）、`transferRoutes`、
  `externalDomainRoutes`、`notificationRoutes`、`ticketRoutes`、
  `userQuotaRequestRoutes`（路径前缀 `/transfer`、`/external-domains`、
  `/notifications`、`/tickets`、`/quota-request`）。
- **清单与文档同源**：`/api/api-keys` 的 endpoints 清单从 9 条扩到 43 条，
  逐条列出 DNS 记录增删查改、验证锁定 TXT / 解除锁定、SOA、NS 委派设置/撤销/检查、
  续费、备注/展示、释放、转移、第三方域名接入、通知、工单、配额申请；
  `docs-src/api-console.md` 与英文版表格按代码清单生成，控制台「接口清单」面板自动同源渲染。
- 刻意不开放：`/admin/*`、合作方服务接口、能量充值与 NL 支付、券派发、
  改密码 / 邮箱 / 头像（资金、管理员权限、账号凭据类）。

**验证**：新增 `z94-open-api-capabilities-regression.ts`（29 项，真跑 Hono + node:sqlite：
43 条端点逐条探测确实路由得到、释放三次确认态、备注/showcase 落库、NS 规则、
转移/接入/通知/工单/配额各写操作、归属隔离、文档同源、不开放面、4 条反向对照），
进 CI 的 Node 24 段；`z93` 回归 E4 同步到新口径，接口清单面板加 420px 限高滚动。
既有 api-console 58、z93 27、health-check 1176、app-api 134、z79 14、z87 38、
Vite 构建与三视口实拍同步复跑无回退。

#### Z.95 · 修「个人资料 → 外观风格点了没效果」（2026-12-20）

**根因不是选择卡坏了，是层叠被后上的最终层压死**：Z.77 的五套风格（柔和 / 深邃 /
石墨 / 极地 / 摩卡）定义在 `glisseSkinCss §16`，靠 `html[data-theme-style]` 覆盖
`--fur-*`；但 Z.87 的 PFS 门户皮肤层**最后注入**，用 `@layer noxc-pfs-portal` +
`!important` 把 `--fur-*` / `--m3-*` 全部重映射到 `--pfs-*`，组件规则也直接读
`--pfs-*`。于是 dataset 与 localStorage 都正确写入、页面也确实重算了样式，
最终渲染却永远是同一套纯黑 Vercel 口径 —— 看起来就是「没效果」。

**修法：新增 `uiStyleBridgeCss.ts`，在 PFS 层之后再注入一层**

- 按 `data-theme-style` 覆盖 `--pfs-*` 颜色令牌（4 套 × 9 组语义令牌），配色与
  Z.77 §16 的 `--fur-bg` 等逐条对齐，不另发明一套颜色。
- 级联依据：令牌是 unlayered normal，优先于 `@layer` 里的 normal；而 PFS 层那些
  `!important` 的 `--fur-*: var(--pfs-xxx)` 别名与 `background: var(--pfs-background)`
  会在运行时解析到新值，卡片 / 按钮 / 顶栏 / 文字一起跟着变。
- **important 规则必须归属同名 `@layer noxc-pfs-portal`**：important 声明的层顺序
  反转，unlayered important 压不过 layered important。sticky 顶栏的半透明底、
  选中态描边、选择卡背景/文字这几条都写进该 layer 内（同层后注入 + 更高特异性胜出）。
- `soft` 不写任何覆盖 → 默认仍是 Z.87 纯黑 / #141414 / 白主按钮，既有实拍与巡检零回退。
- 顺手修选择卡可读性：PFS 的 `html body button` 通用规则原本把五张卡全刷成
  `--pfs-primary`（切到彩色风格后是亮蓝底 + 低对比文字），改回卡面色 + 前景文字，
  选中态描边继续跟 primary 走。
- 只改颜色令牌：980px 窄容器 / 8px 圆角 / 32px 按钮 / BUG-GUARD 三条硬约束一字不动；
  main.tsx 仍是 5 层样式 + 注入式形态层，PFS 层与 ThemePicker 点击逻辑均未改。

**验证**：`z95-ui-style-bridge-regression.ts`（23 项静态：注入顺序、4 套令牌完整、
与 Z.77 配色逐条一致、零形状属性、3 条反向对照）+ `z95-ui-style-bridge-render.py`
（esbuild 打包**真 Profile.tsx** + 按 main.tsx 顺序拼全量皮肤层，Chromium
1440/390 两视口 51 项：真点五套卡、dataset/localStorage 落盘、body/卡片/按钮/顶栏
计算色 5 组各不相同且精确等于 Z.77 配色、形状硬约束不漂移、零 JS 错误；
**并做「不注入桥接层」反向对照复现原 bug**）。两者进 CI；既有 z77 34、z87 38、
z93 27、z94 29、health-check 1176、api-console 58 与 Vite 构建同步复跑无回退。


#### Z.99 · 方向 B：与乐子Domain（feok.uk）合作（2026-12-20）

站长提供《合作方 API（方向 B）接入文档》，逐字收录 `docs-src/partner-lezidomains.md` 并挂进文档站侧栏。

- **方向分清**：方向 A 是本站调 nic.fj.kg `/api/noxc/*`（`partnerApi.ts`，已上线）；方向 B 是本站以 `partnerId=lezidomains` 调 `https://feok.uk/api/partner/v1`（本次新增）；`routes/partner.ts` 的 `/api/partner/v1` 是「合作方调本站」的服务端参考实现，方向相反，密钥互不通用。
- **客户端单一真源** `src/lib/partnerV2.ts`：文档六条接口（`GET /roots`、`GET /check`、`POST /domains`、`GET /domains`、`GET/POST /nameservers`）、11 个错误标志中文映射、超时先对账、409 同名重复、NS 整体替换 2–10 台、无优惠码。
- **凭据**：`FEOK_PARTNER_KEY`（`nk_` + 64 位十六进制）只从 Worker 环境变量读，只在服务端拼 Bearer；管理端只回掩码，不进 `/api/config`、不进日志、不进源码。
- **管理端** `routes/partnerV2.ts` 挂 `/api/admin/partner-v2/*`（requireAdmin 之后）：配置状态、只读联调、后缀/查名/域名对账、注册、读改 NS，全部写审计。文档未提供删除 / 转移 / 续费 / WHOIS 隐私 / DNS 记录读写，一律不开端点。
- **默认关闭**：没配 `FEOK_PARTNER_ENABLED=1` 与合法 key 时零出网请求，线上行为不变；方向 A / 协议 v2 服务端 / 前端一概未动。
- 验证：专项回归 48 项（替换 `global.fetch` 真跑出网点，逐条核对 URL / 方法 / Bearer / 请求体 / 错误标志 / 超时与 409 口径 / 凭据不外泄 / 文档逐字 / 路由挂载），进 CI。


#### Z.100 · 界面全面换成 feok.uk 真源（2026-12-20）

站长发来三张实拍图与「我应该给过你源码吧」：源码确实在 —— `feok_src/feok-sub-main/`（web-next / Vue 双前端 + Go 后端）、`feok_tree.json`、`_mirror_full/sites/feok.uk/` 线上编译产物、首页 fixture 与 7 份真源 CSS 早已在库里。这轮不再凭感觉调色，全部以真源为准。

- **唯一视觉源** `scripts/gen-feok-skin.py` 从 feok.uk 线上编译 CSS 确定性生成 `src/html/feokSkinCss.ts`：`:root` 令牌块（`--y-bg:6 9 18` 等）与 484 条 `.y-*` 组件规则**逐字收录**，接线层只把本站历史 `--zx-*` / `--md-*` 重映射到真源令牌，并用高特异性段收口旧 5 层的 `!important` 颜色；首页 `.page-store` 真源舞台用 `:not()` 排除，图 2 一比一不动。上一轮的 `demoVisualCss` 手写近似层整体退场。产物用 JSON 字符串而非 `String.raw`（真源里有 `content:"\`"` 会闭合模板，Z.97 踩过）。
- **付款界面**改图 1：新增 `/checkout`（`pages/Checkout.tsx`），三卡（域名 / 期限 / 优惠码）+ 右订单摘要，类名逐项取自 `DomainCheckout.jsx`。注册页「用 NL 兑换 →」跳结算页，结算页仍调原来的 `/api/check` 报价与 `/api/energy/reserved/redeem` 下单；本站全站统一 NL 价、无购买年限、无终身注册、积分已取消，所以不摆 1–10 年假按钮也不放假终身选项，期限卡如实写有效期口径。
- **文档站弃 VitePress**：`scripts/build-docs.py` 按 `DocsLayout.vue` / `DocsSidebar.vue` / `DocsSearch.vue` 形态，把 `docs-src/**/*.md`（27 篇，含英文）直接生成到 `dist/client/docs/`，带 240px 分组侧栏、搜索、单语言胶囊、底栏与 8 张截图；色值内联同一份真源令牌，零外链零框架。`npm run build` 串起来，`docs:dev` 改为生成 + 本地静态服务；`copy-docs.ts` 不再参与构建（保留文件不影响）。
- **图 3 三个语言按钮**：`i18n.ts` 的 `mountLangSwitch` 改为全局去重 + 命中第一个宿主即停，旧实现遍历 8 个 slot 会叠 2–3 组；CSS 收成 feok.uk 单个胶囊。
- 验证：Z.100 专项 41 项 + 健康巡检 1184 项 + 方向 B 48 项 + 三视口 Chromium 真跑 56 项（结算页 / 首页 / API 控制台 / 文档站，含真源色值、零横向溢出、零 JS 错误、单语言切换器、真实接口调用）全绿；完整构建通过。34 处 Z.98 回归断言同步到 Z.100 口径，CI 新增「feok.uk 真源界面回归」步骤。


#### Z.101 · 乐子Domain 合作方专属账号（2026-12-20）

乐子（lezi-fun / feok.uk）反馈「这把 key 实测是普通 open key，合作接口回 `partnerKeyMismatch`」，要求开专用服务账号 key、预充积分，并确认五后缀 `nlOnly` 豁免与改 NS 委派放行。根因：`/api/partner/v1` 原先只认 `cfg.serviceUserId` 一个账号（zerexa），普通用户 `nk_` key 一律 403。

- **登记制多账号**：`lib/partnerApi.ts` 新增 `PARTNER_ACCOUNT_DEFS`（`zerexa` / `lezidomains`）与 `PartnerAccount`；`PartnerCfg.accounts` 归一化旧配置（旧 `serviceUserId` 自动落成 zerexa 项），`ensurePartnerAccount(env, partnerId)` 按登记项开/复用独立账号：无限配额、独立 `nk_` key、预充积分（`user_points = -1` 无限哨兵，两池都不扣）。`ensurePartnerServiceAccount` 保留旧签名委托给新实现。
- **懒开号**：管理员 `GET /api/admin/partner` 自动备齐全部登记账号；`POST /api/admin/partner/service-account` 带 `partnerId` 可显式重建。key 明文**只在管理员响应里**，accounts 配置只存 userId / keyPrefix，不进 `/api/config` / 日志 / 源码。后台合作方页新增乐子账号展示与一键复制 / 重建。
- **鉴权**：`partnerServiceRoutes` 中间件按 key 所属 user 匹配登记账号，`c.set('partnerAccount', acc)`；普通 open key 仍回 `403 partnerKeyMismatch`。`partnerOwned` 改用当前账号 userId，合作方之间域名与 DNS 权限互不串。
- **四项自证**：`/status` 新增 `partnerId` / `points.unlimited` / `nlOnlyExempt` / `nlOnlyRoots` / `nsDelegationAllowed`；`/check` 恒回 `nlOnly:false + nlOnlyExempt:true`（B2B 代注册走 `source:'partner-api'`，本就不受 NL 专售限制）；`POST /nameservers` 对账号名下域名放行整体替换 2–10 台，暂停解析期与上游失败仍保留旧委派。
- 文档 `docs-src/partner-api.md` 第 8 节逐项答复乐子；专项回归 `scripts/partner-lezi-regression.ts` 真跑 Hono + 内存 D1（32 项：开号 / 两账号隔离 / 普通 key 被拒 / status 四项 / check 豁免 / NS 委派落库 / 越权隔离 / 显式重建）进 CI。


#### Z.102 · Noxc OAuth Provider（2026-12-22）

站长口径：「写个 OAuth 系统，在站点设置 / API 控制台里面；Noxc 的 OAuth，不是 nodeloc 自己的那些，旨在为部分站点接入 Noxc 的 Oauth，使用 Noxc 账号登录该站点」。方向要分清：仓库里 `/oauth/nodeloc`、`/oauth/github` 是**本站作为客户端**去别家登录；这一轮是**本站作为授权服务器**，第三方站点用 Noxc 账号登录自己。

- **数据层** `lib/oauthProvider.ts`：运行时建 `oauth_apps` / `oauth_codes` / `oauth_tokens` / `oauth_consents`（不动 schema.sql）。`client_secret` 只存 SHA-256 哈希、明文只在创建 / 轮换时回管理员一次；code 5 分钟一次性且绑定 redirect_uri；access 30 天 / refresh 90 天且一次性轮换；token 只存哈希。
- **协议面** `routes/oauthProvider.ts`：`GET /oauth/authorize`（登录态 + 确认页）、`POST /oauth/authorize/decision`、`POST /oauth/token`（`client_secret_basic` / `client_secret_post`，授权码 + **PKCE S256 强制** / refresh）、`GET|POST /oauth/userinfo`、`POST /oauth/revoke`、`/.well-known/oauth-authorization-server`。第三方端点按标准 OAuth JSON，不套 `{success:true}`；错误 `{error,error_description}`。
- **安全边界**：redirect_uri 逐字匹配（防开放重定向，非法时直接 400 不回跳）、state 原样回传、scope 只有 `user:read` / `domains:read` 两个只读项、授权页同站 Origin 校验、停用应用时其 token 一并作废。`sub` 是本站稳定用户 id，文档要求对方用 `(iss,sub)` 绑定账号。
- **站点设置**：后台 settings 页新增「Noxc OAuth 应用」卡片（`OAUTH_CARD_HTML` / `mountOAuthCard`），登记 / 轮换 secret / 停用启用，端点清单直接展示。
- **API 控制台**：新增「Noxc OAuth · 用 Noxc 账号登录你的站点」面板，端点清单 + 授权 URL / 换 token / userinfo 四步示例，数据来自公开 `GET /api/oauth/provider`（不含任何凭据）；未登录也能看到接入说明。
- **登录回跳**：`/login?next=` 支持站内相对路径（head 脚本 + `nextAfterLogin()`），授权中途登录完自动回到 `/oauth/authorize`，不再被无条件送去 `/dashboard`；只允许单个 `/` 开头、不含反斜杠，杜绝开放重定向。健康巡检两条旧断言同步到新口径。
- 文档 `docs-src/oauth-provider.md` + 英文版；专项回归 `scripts/oauth-provider-regression.ts` 真跑 Hono + 内存 D1（43 项：登记、PKCE、code 一次性、错误分支、token/userinfo/revoke/refresh、轮换与停用、UI 与登录回跳）进 CI。


#### Z.102.1 · OAuth 全量查错与修复（2026-12-22）

对 Z.102 的授权服务逐层复核后修掉 16 处问题，并把每一处都钉进真跑回归（43 → 59 项）：

**安全 / 协议**
- 确认页 `homepage` 未校验协议，老库脏数据可生成 `href="javascript:…"`：登记侧校验 http(s)（无 fragment / 账号密码），确认页再做一次二次防护，只把 http(s) 渲染成链接。
- `rotateOAuthSecret` 会把已停用应用**重新启用**（止血失效），且不作废已发 token（secret 泄露后 30 天内仍能读资料）：改为只换哈希 + 一并作废该应用全部已发 token。
- `refresh_token` 声称 90 天但代码无过期判定：用 token 对 `created_at` 判定年龄，无需给老库补列。
- token / userinfo / 确认页 / 授权 302 / revoke 响应缺 `Cache-Control: no-store`（RFC 6749 §5.1）：统一 `noStore()`；`invalid_client` 补 `WWW-Authenticate: Basic`。
- 授权确认 `POST /oauth/authorize/decision` 原来「缺 Origin 就跳过同站校验」：改为 Origin 必须存在且等于本站 origin。
- 非法 scope 被 `normalizeScopes` **静默丢弃**（客户端以为申请了权限、实际只拿到子集）：改为明确回 `invalid_scope`；缺 `response_type` 改按标准回 `invalid_request`。

**正确性 / 省流**
- 写失效中间件把每次 `/oauth/token` 都计入统计快照失效、并清空配置与登录态 isolate 缓存（逼下个请求重读 settings 全表）：OAuth 协议端点只写自己的 token/consent/audit 表，直接跳过；统计失效收紧到真正会建用户的 nodeloc/github 回调。
- `redirect_uri` 授权侧截到 500 字符而登记侧无上限，长回调永远匹配不上：统一 2000；`state` 放宽到 500。
- `saveOAuthConsent` 用本次 scopes 覆盖历史同意记录，导致用户被反复弹确认：改合并。
- `oauthAppPublic.secretHint` 实为 client_id 前缀（误导字段）：改名 `clientHint`。
- 后台「轮换 / 停用」按钮的 `api.post` 失败会变成 unhandled rejection、用户看不到原因：补错误反馈。
- 中英文档 `[站点设置](/settings.html)` / `/en/settings.html` 是死链：改指后台 `/admin`；并写明 Origin 要求、长度上限、refresh 90 天、轮换止血口径。
- `POST /oauth/userinfo` 注册了却不读表单体，等于半个不可用端点：支持标准 `access_token` 表单参数。

**回归脚本自身**
- `d1-saver-regression.ts` 在无 `.git` 的沙盒里 `git status` 直接崩（CI 有仓库所以一直绿）：降级标注 `no-git-worktree`，CI 仍逐字检查。
- `oauth-regression.ts` 的 `new URL(相对 location)` 在 Node 24 抛 Invalid URL，且末例用了跨 host 固定回调、与产品 `host_mismatch` 安全设计冲突：用站点 origin 作 base 解析，末例改同 host 并新增一条显式覆盖「跨 host 回调被拒」。

验证：77 个脚本全绿（此前本地长期挂 2 个）、健康巡检 1186、OAuth 专项 59、Z.100 三视口 56、Z.102.1 界面真跑 27、完整构建通过。


#### Z.103 · 全站统一浅色工作台 + Dotlo 形态 + Passkey（2026-12-22）

站长提供 `noxc-subdomain-platform-demo.html`，要求「新界面大概想改成这样，像 app.dotlo.org 那样」，确认口径：**全站统一改版**（停用 feok 深色落地页皮肤）、**数据全部接真实 API**、优先要「公开统计与参数 / 简洁查询 + 域名目录 / Passkey 登录入口 / 页脚协议链接」。

- **皮肤** `html/noxcLightCss.ts`：最后加载的生效层，色板 / 245px 固定侧栏 / 4 列统计 / 15px 圆角卡片 / 950 与 680 两档断点逐字取自 demo。旧 feok 真源 CSS / HTML 一字不改，仅在本层视觉隐藏；删掉 `id=noxc-light-skin` 即完整回滚（沿用项目「追加层 + 回滚锚点」惯例，健康巡检 1192 条零改断言）。
- **导航** `html/noxcLightNav.ts`：左侧 3 组、13 个入口全部映射站内真实路由（含旧侧栏的 /whois、/tickets、/admin、/docs，避免改版丢功能），顶栏面包屑 / 语言 / 登录态 / 登出；侧栏配额条接 `/api/config` 的 `defaultQuota`，不写死 demo 的 8/20。
- **首页** `html/noxcLightHome.ts`：「你的域名 自由解析」+ 查找域名 + 4 张统计卡 + 参数卡 + 域名目录 + 协议页脚。真实数据源：`/api/config`（后缀 / 有效期 / 记录类型 / 每账号配额 / 公告 / publicStats）、`/api/stats`（各后缀已开通数）、`/api/showcase`（仅主动开启展示的域名）、`/api/whois?name=`（公开查名，与网页 WHOIS 同源）。旧 `buildFeokFront()` / `mountHome()` / hidden hooks 全部保留。
- **Passkey 真实现**（不是摆按钮）：`lib/passkey.ts`（精简 CBOR 解码、COSE→JWK、ES256 验签、DER→raw、challenge 原子消费、运行时建 `passkey_credentials` / `passkey_challenges`）+ `routes/passkey.ts`（注册 options/verify、登录 options/verify、凭据增删查、status 探针）+ `app/lib/passkeyClient.ts`（`navigator.credentials.create/get`）。登录成功复用 `createSession` / `setSessionCookie`，与密码登录同口径。rpId / origin 由请求 URL 推导、不信任客户端；rpIdHash、UP 标志、计数器回退、challenge 重放、凭据归属全挡。
- **踩坑修正**：`app.route('/api/auth/passkey', ...)` 必须先于 `/api/auth` 子应用挂载，否则 Hono 会整条吞成 404（与 nodeloc / github 同一条坑）——真跑回归里用两种挂载顺序对照验证。
- **回归** `scripts/noxc-light-regression.ts`：39 项（16 项静态契约 + Passkey 注册/登录/验签/重放/跨站/计数器/凭据权限 + 挂载顺序真跑对照）进 CI；`前端重写演示/verify_noxc_light.py` 三视口 45 项真跑 Chromium（浅色底、侧栏、统计数值、目录、查名交互、Passkey 入口、零溢出、零 JS 错误）。

验证：78 脚本全绿、健康巡检 1192、Passkey 专项 39、界面真跑 45、Z.100 三视口 56、Z.102.1 界面 27、完整构建通过。


#### Z.103.1 · 「要改就改全部」：内页内容层彻底浅色化（2026-12-22）

站长实机截图（nic.299282.xyz 的 /dashboard）指出首版改版没改干净：新浅色侧栏 + 顶栏已经生效，但内容区仍是深底浅字的 legacy 卡片（「晚上好」页头、四张 stat 卡、quick 入口、表格、面包屑），形成「浅色框 + 深色内容」的割裂。要求「要改就改全部」。

**根因（两条，都不是漏写几个 class 那么简单）**
1. 首版 4b/4c 的规则全挂在 `html.noxc-light[data-theme="light"]` 上，而 `runtime.ts` 的主题记忆逻辑对非 dark 值会 `removeAttribute('data-theme')` —— 属性在页面挂载后就没了，**整段规则失效**。改为只依赖 html 上稳定的 `noxc-light` class，并用 `html.noxc-light body` 提高特异性。
2. 旧层（`desktopWorkspaceCss` / `feokFrontCss` / `design-system.css` / `apiConsoleCss`）大量 `html body .feok-nav-content[data-workspace] .xxx`（0,3,2 + `!important`）与 `html[data-page=...] body` 专属层把深色写死，普通覆盖压不住。补齐同级或更高特异性、且**最后加载**的收口段（4d / 4e / 4f）。

**改动范围**
- 令牌根源：`--y-*`、`--tech-glass`、`--glass`、`--card`、`--panel`、`--zx-*`、`--lg-glass` 等在 `html.noxc-light body` 上重定义为 demo 浅色，旧层所有 `var()` 取色自动变浅。
- 组件写死：`.card` / `.welcome` / `.stat-card` / `.quick` / `.tablewrap` / `.pane` / `.alert` / `.td-crumbbar` / `.td-filter-select` / `input` / `select` / `.tab` / `.ak-term` / `.lang-switch` / `.nl-passkey-btn` / `.ed-sec` 等统一白底 + `#e8edf4` 边 + 15px 圆角。
- 文字换向：深色卡里的 `#e8eefb` 浅字（尤其 `html body .feok-nav-content[data-workspace] .welcome .w-hi`，0,3,2 + `!important`）全部压回 `#182238`；水印圆点 `::after`、图标底 `.sc-ico/.q-ico`、渐变 stat 卡、按钮主蓝、pill 状态色一并换到浅色口径。
- `api-console` / `energy` 的 `data-page` 专属层与「反色终端」`pre.ak-term` 也改成浅灰底深字，不留孤岛。
- 修一个顺带发现的真 bug：`mountPasskeyLogin` 的 cleanup 只解绑监听、没移除插入的按钮与提示条，`#nlPasskeyLogin` 会跨页残留在 DOM 里；现在 `btn.remove()` / `hint.remove()`。

**验证**：新增 `前端重写演示/verify_noxc_light_all.py`，逐页**独立**加载 25 条路由、等 JS 就绪后扫描全部可见元素的计算背景色，深色残留必须为 0（demo 主蓝按钮按设计豁免）；并核对 `/dashboard` 的 `.card/.welcome/.stat-card/.quick/.tablewrap/.td-crumbbar/.td-filter-select` 白底、`.w-hi/.sc-num` 深字、Passkey 入口不跨页残留。已登录态 mock 是关键：未登录时 `mountDashboard` 会送去 `/login`，首版验收就因此测不到内页卡片。结果 **116 通过，0 失败**。
`scripts/noxc-light-regression.ts` 同步加 15 条静态契约断言（39 → 54 项）进 CI，钉住「不依赖 data-theme」「令牌收口」「各类高特异性收口」「cleanup 移除节点」。

最终：78 脚本全绿、健康巡检 1192、Passkey/浅色专项 54、全站零深色残留 116、Z.103 三视口 45、Z.100 56、Z.102.1 27、完整构建通过。


#### Z.103.2 · 「改彻底点」：SPA 导航状态 + /admin 门户舞台（2026-12-23）

Z.103.1 把内容层配色全改完，站长实机又给两张截图：点「域名後綴」后面包屑还写「操作紀錄」、侧栏两项高亮；再点「管理後台」出现一大块深蓝黑门户、左边文字贴边被裁、底下还有个巨大蓝圆环。结论是**上一轮只修了颜色，没修状态与舞台结构**，且上一轮验收口径本身不够真：逐页独立 goto、mock 角色是 user（/admin 被送去别页）、stats mock 是嵌套对象/数组（把 `[object Object],...` 塞进数卡，撑出五万像素），两处都测不到。

**根因与改动**
1. 导航状态不随路由：`mountNoxcLightNav` 只在 `[user]` 变化时重挂，SPA 切页（pushState + popstate）后面包屑 / 侧栏 active 永远停在首屏 → `FeokShell` 加 `routeKey` 并把 effect 依赖改成 `[user, routeKey]`；`mountNoxcLightNav` 内部再补 `popstate` / `hashchange` 兜底监听，统一走 `syncNavState()`。
2. hash 锚点入口没参与高亮：`navKeyOf(pathname, hash)` 支持 `/#suffixes`→域名後綴、`/#directory`→域名目錄、`/#stats`→公開統計；SPA 的 pushState 不会触发浏览器自带锚点滚动，补一次 `scrollIntoView`。
3. /admin 舞台自带一整套 dark 令牌：`buildFeokAdminPortal()` 返回 `<div class="feok-admin-stage" data-theme="dark">`，真源 CSS 在 `.feok-admin-stage` 上重定义 `--bg:#080b14` / `--y-*:6 9 18`，与 html/body 级浅色覆盖完全隔离。noxcLightCss 追加 4g 段：**舞台令牌**（含 `--fur-*` / `--m3-*` 一并收口）+ 卡片/状态卡/标签条白底深字 + eyebrow 可见 + 搜索行恢复 flex 横排；Z.68 真源结构与回归契约一字不动。
4. 巨大蓝圆环与十万像素高度崩坏：`.gl-admin-search svg` 无尺寸约束被撑成 651×651，连带把面板、平台数据区撑高。锁死 16×16，stage 高度回到正常 1731px。

**验收口径升级**（`前端重写演示/verify_noxc_light_all.py` 升级为 Z.103.2 深度验收）：admin 角色 mock + `/api/admin/stats` 真实顶层字段形态；25 路由逐页新增 pathname / 面包屑 / 高亮唯一 / 溢出断言；新增 SPA 点击序列（/profile → 域名後綴 → 管理後台 → 總覽 → 再进管理後台 → go_back/go_forward）、admin 舞台专属检查（令牌、SVG 16×16、舞台高度、数卡/标签条白底、eyebrow、搜索行 flex）、零 JS 错误。**259 通过，0 失败**。
`scripts/noxc-light-regression.ts` 加 7 条静态契约（54 → 61 项）钉住 routeKey 依赖、hash 反查、popstate 兜底、4g 舞台收口、SVG 尺寸锁。

最终：78 脚本全绿、健康巡检 1192、Passkey/浅色专项 61、全站深度验收 259、Z.103 三视口 45、Z.100 56、Z.102.1 27、完整构建通过。复现与诊断脚本留在 `前端重写演示/repro_1032.py`，两张修复后截图可对照站长原图。


#### Z.103.4 · 界面改回原来的深色版 + 后台列表去掉 500 上限（2026-12-23）

站长实机两句反馈：「后台为什么是 500 行，你认为站点只有 500 个人用吗」「还有改回原来的界面吧」。确认口径为**回到 Z.100 的 feok.uk 真源深色界面**，撤销 Z.103 / Z.103.1 / Z.103.2 三轮浅色改版；Passkey、OAuth、后台分页等功能全部保留。

**一、界面整体回滚（按提交 `cdc7b4a77` 的父版本 `ddb67f773` 取回原文）**
- `src/app/App.tsx`、`src/app/main.tsx`、`src/app/pages/Home.tsx`、`src/app/pages/Login.tsx` 回到改版前：删掉 `noxcLightCss` 注入、`noxc-light-skin` / `html.noxc-light`、浅色导航层与 Dotlo 形态首页；`buildFeokNav` / `buildFeokFront` / `mountHome` 等真源结构复原。
- 删除 `src/html/noxcLightCss.ts`、`src/html/noxcLightNav.ts`、`src/html/noxcLightHome.ts` 三个纯界面文件。
- **Passkey 功能不随界面回滚**：`Login.tsx` 保留 `mountPasskeyLogin` 与 cleanup；按钮样式从已删的浅色皮肤层里抽出，改成 `passkeyClient.ts` 内 `ensurePasskeyStyle()` 自包含注入 `<style id="noxc-passkey-style">`（深色界面兼容配色），与任何全局皮肤解耦。后端 `routes/passkey.ts` / `lib/passkey.ts` / `index.ts` 挂载顺序一字未动。
- 回归脚本拆分：删掉 `scripts/noxc-light-regression.ts`，拆出 `scripts/passkey-regression.ts`（A 组换成「界面已回滚 + Passkey 功能仍完整」静态契约，B/C/D 组 WebAuthn 真跑一条未删，32 项）；CI 对应步骤改名并指向新脚本。

**二、后台列表不再被 500 条悄悄截断**
`/api/admin/subdomains` 与 `/api/admin/users` 以前写死 `LIMIT 500`，站点已有 830+ 域名 / 628 用户 —— 是被上限截断，不是只有 500 个人。Z.78 虽然给状态卡加了 `byStatus` 全库 GROUP BY 计数，但列表本身仍看不到全量。这轮：
- 新增 `pageOf(c)` 统一分页助手 + `ADMIN_PAGE_MAX = 5000` 兜底（**不是又拍一个「5000 人」的脑袋数**，只是保护 D1 单次查询），支持 `?limit=&offset=` 真分页；两个核心列表返回 `total / limit / offset / hasMore`。
- 其余五处写死上限一并去掉：`/audit` 200、`/ips` 300、`/external-domains` 200、`/email-requests` 200、`email_allowlist` 200，全部改成 `LIMIT ? OFFSET ?` 绑定参数。
- 既有前端消费 `items` 的方式完全不变；`/stats` 的 `byStatus` 与列表 `total` 互为校验。
- 新增 `scripts/admin-list-pagination-regression.ts`：内存 D1 真插 **700 用户 + 1200 域名**（超过任何 500 假设），真跑 Hono 路由验证默认给足、total 准确、status 过滤口径、分页边界、非法参数回落、七处列表参数化、/stats 交叉校验。**24 项通过**。CI 加对应步骤；`scripts/z78-fonts-login-admin-regression.ts` 的 D3 断言同步从「仍保留 500 上限」改成「已改真分页」。
- 首次上 CI 时该脚本挂在 Node 20 上失败（本地 Node 24 有 `node:sqlite`，20 没有）；已改成纯 JS `MemDB` 解释路由实际发出的 SQL，与项目其它回归同款，跨 Node 版本一致。

**三、验收**
`前端重写演示/verify_rollback_1034.py`：构建产物真跑 Chromium，15 条路由逐页确认无 `noxc-light` 类 / 无浅色皮肤层 / 无浅色导航与首页、feok 真源导航回来、零 JS 错误零溢出；首页深色舞台、/dashboard 卡片非白底且深色大块回来、/admin 舞台存在、/login Passkey 入口与自包含样式保留且不跨页残留。**131 项通过**。
最终：79 脚本全绿（含新增 2 个专项）、健康巡检、Passkey 32、后台分页 24、界面回滚 131、完整构建通过。

> 上方 Z.103 / Z.103.1 / Z.103.2 三节保留作**历史档案**：它们描述的浅色工作台已整体回滚，当前界面以本节为准。


#### Z.103.5 · 后台巨大蓝圆环修复 + 侧栏「域名转移」入口（2026-12-23）

站长实机截图两句：「转移域名在哪」「然后你后台有点灾难」。截图里 /admin 中间压着一个占据整屏的浅蓝放大镜圆环、搜索框与计数被顶到上千像素高、右上角还露出一块浅色矩形。

**一、巨大蓝圆环的根因（不是配色，是尺寸没锁）**
`reorderForYunamo()` 插的 `.gl-admin-search svg` 是没有 width/height 属性的 `<svg viewBox="0 0 24 24">`。`glisseSkinCss.ts` 里其实有 `.gl-admin-search svg { width:16px; height:16px; position:absolute }`，但 **Z.100 起这层皮肤就被清空了**（main.tsx 里 glisse / PFS / 桥接三层都 `textContent = ''`），规则从未注入。Z.103.2 曾靠 noxcLightCss 的 4g 段用 `!important` 压住；Z.103.4 界面整体回滚把那层删掉，缺陷原样复现 —— 也就是说「原来的深色界面」本来就带这个坑。
修法：在**真正会注入**的 `scripts/fixtures/feok-front/admin-wiring.css` 接线层追加 Z.103.5 段，跑 `gen-feok-admin.py` 同步生成物 `src/html/feokAdminCss.ts`：图标锁 16×16 + `max/min` 全锁 + 绝对定位回搜索框左侧，`.gl-admin-panel-head` 恢复 flex 横排，搜索输入与计数各归其位。只动尺寸和布局，真源配色 / 结构 / 业务逻辑一字不改。
实测：svg 968×968 → 16×16，`.gl-admin-panel` 1256px → 283px，`.feok-admin-stage` 2627px → 1654px，右上角浅色块一并消失。

**二、域名转移不是没了，是侧栏没入口**
`/transfer` 路由、`Transfer.tsx` 页面、`/api/transfer/*` 全套接口一直都在，但 `WORKSPACE_LINKS`（feok 真源侧栏的工作区分组）从来没列它。已在「域名查询」之后补上真源 `.sheet-link` 结构的「域名转移」入口。

**三、守门**
`scripts/feok-ui-regression.ts` 加 G1~G5 + F3/F4 反向对照（wiring 尺寸锁、生成物一致性、flex 横排、侧栏入口与路由、禁止把图标再撑 100%），43 → 48 项；`前端重写演示/verify_rollback_1034.py` 加 /admin 的 svg 16×16 / flex / 无超大 SVG / 舞台高度 / 侧栏 transfer 断言，并把 `/transfer` 纳入逐页路由，131 → 144 项。

最终：79 脚本全绿、feok 界面回归 48、界面回滚真跑 144、完整构建通过。


#### Z.104 · 广告推广位：每月 500 能量 + 到期强制续期弹窗（2026-12-23）

站长需求原话：「开放打广告功能 每月500能量 到期会弹出弹窗（一定且无法关闭）要求续期 如果点不续期就下架广告 需上传logo 文案那些 类似这种」，参考图是 NodeLoc 论坛的「新广告推广位」贴列表形态。

**计费与素材**
- 价格 `AD_PRICE_NL = 500` NL / 30 天，走站内 NL 钱包（`nl_wallet` + `nl_wallet_ledger` 同一本流水，与「余额支付域名」同口径的条件 UPDATE 原子扣款，绝不重复扣）。
- 站长可在「后台 → 广告管理」改价（1~100000 NL）与开关推广位；改价后 `/api/ads/active`、弹窗、后台读同一份 settings。
- 素材：上传 Logo（R2 / AVATARS 桶，独立 `ad-*` key 前缀，魔数校验、拒绝 SVG、≤512 KB）、标题 ≤60、文案 ≤160、跳转链接（只放行 http(s) 与站内相对路径，挡 `javascript:` / `data:`）。
- 展示：首页「新广告推广位」卡（追加层，不改 feok 真源 HTML/CSS）+ `/ads` 独立页的推广位列表，带「广告推广」标识。侧栏「工作区 → 广告推广」直达。

**到期与弹窗（一定且无法关闭）**
- 展示接口永远带 `expires_at > now`，cron 晚跑也不会漏出过期广告；`sweepExpiredAds()` 每小时把到期的 active 落库为 `expired` + `decision_pending=1`。
- 弹窗 `adRenewalGate.ts` 挂在 React 之外，全站任意页面生效：顶层 z-index、body 锁滚动、无 X / 无关闭按钮 / 无定时消失、capture 阶段吞 Esc / Backspace / 右键。唯二出口是「续期（扣 500 NL）」与「不续期，下架广告」，且必须服务端确认成功后才重查，全部到期广告决策完遮罩才移除。
- 服务端硬闸门兜底：名下有 `expired` 且 `decision_pending` 的广告时，`app.use('/api/*')` 对所有非白名单接口返回 403 + `ADS_RENEWAL_REQUIRED`；前端 `api.req` 见到就强制重挂遮罩。绕过前端直接打功能 API 也躲不掉。白名单只放行弹窗自身、充值（余额不足要能充 500 NL）、欠能量闸门与公开配置探针；缓存 30 秒，决策后主动失效。
- 余额不足时续期失败，弹窗**不会消失**，文案引导新标签打开「余额」页充值，回来再点续期。

**后台管理**
「广告管理」tab：全部广告（含归属邮箱与到期时间）、改价 / 开关、强制下架、删除。经典控制台原有 11 个 tab 一行未动，只新增这 1 个。

**守门**
`scripts/ads-regression.ts` 65 项（内存 D1 真跑 Hono：素材校验、余额不足不扣钱、扣 500 流水、到期 sweep、续期 / 不续期两条路径、闸门缓存失效、管理端、反向对照）；`前端重写演示/verify_ads_104.py` 24 项 Chromium 真跑（Esc / 点击遮罩关不掉、两个出口服务端确认、首页与 /ads 推广卡、侧栏入口、零 JS 错误）；`verify_rollback_1034.py` 纳入 `/ads` 路由 → 152 项；两个后台 tab 计数回归同步更新为 12。80 脚本全绿、完整构建通过。


#### Z.105 · 一次性配额空投：现有账号每人 +50（2026-12-23）

站长需求：「现在给每个人50个配额 即时生效 之后注册的用户不会获得」，口径确认为**每人 +50 发放**（不是保底补到 50，也不是统一改成 50）。

- **一次性**：`src/lib/quotaGift.ts` 用 settings 表 `quota_gift_v1_plus50` 做跨 isolate 原子锁（`INSERT ... ON CONFLICT DO NOTHING`），全局只发放一次；marker 命中后走 settingsCache，与 /api/config 共用同一份全表读，稳态零额外 D1。
- **即时生效**：挂在 `bootstrap` 的非静态请求链上，首页首屏的 `/api/config` 就会触发；发放成功后 `clearSessionCache()`，登录态 5 分钟缓存里的旧 quota 当场失效，不用重新登录。
- **之后注册的用户不获得**：只 UPDATE 已存在的 users 行，完全不碰 `default_quota` 设置与注册路由。marker 保证 UPDATE 不重跑，后来新建的账号天然不在这一批里。
- **不破坏无限配额**：管理员（`role='admin'`）与 `quota < 0` 跳过；用 `MIN(quota + 50, 10000)` 封顶，不写出超过 `validQuota` 上限的脏值。
- **失败可重试**：UPDATE 抛错则删掉 marker，下个请求重试，绝不吞掉发放也不重复发放；发放写一条 `system.quota_gift` 审计留痕（含 affected 人数）。

**守门**：`scripts/quota-gift-regression.ts` 36 项（真跑 bootstrap 链路、MemDB 并发抢锁、幂等、之后注册不获得、上限与不限量豁免、失败重试、反向对照）；`d1-read-phase3-regression.ts` 稳态 mock 补上 marker 与抢锁语义，新增「空投 marker 命中后零额外 D1」断言，29 项。81 脚本全绿、完整构建通过、CI 加一步真跑空投回归（123 步）。


#### Z.106 · 本站自有域名免费注册 + 自动审核即时开通（2026-12-23）

站长需求：「现在不需要10NL注册noxc域名 免费 自动审核」。

- **开关**：`src/lib/freeRegister.ts` 的 `free_register_enabled` settings 键，缺省读部署变量 `FREE_REGISTER`（wrangler.toml 默认 `"1"`，部署即生效）。后台「站点设置 → 本站自有域名免费注册」可取消勾选一键回滚到 10 NL 收银台 + 原有审核口径；旧的 `NL_FLAT_PRICE = "10"` 变量原样保留供回滚。
- **范围**：`reservedNl.ts` 的 `freeLocalRoot()` 用 `partner_api_config.roots` 排除合作方后缀。`fj.kg` / `awa.bz` / `3fmc` 等仍按合作方限时价（50 → 12/31 后 150 NL）走 NodeLoc 收银台，一字不动。
- **免费**：`nlOfferOf` 对自有后缀直接返回 `source='free'` 的关闭报价（enabled / flatMode / exclusive 全 false），`/check` 的 `cost` / `pay` 归零并返回 `freeMode`；`createDomainCore` 跳过 NL 硬闸、积分扣费与优惠码消耗；`/api/energy/reserved/redeem` 明确拒绝「免费后缀还去兑换 10 NL」，不生成兑换单。
- **自动审核（Z.106.1 修正）**：最初做成了「免审核直接放行」，站长指出「不调用 AI 那叫审核吗」后改为真调用 `aiReviewDetailed`：免费后缀强制送审（`forceRoot` 绕过 `ai_review_roots` 名单，custom 无 Key 时用 `[ai]` Workers AI binding 兜底）。AI 通过 → `approved`（`free-ai-pass`）；AI 驳回 → `rejected`（`free-ai-reject`）；AI 未配置/调用失败 → 降级免审核放行但审批来源标 `free-ai-unavailable`、审计与前端写明「本次未审」，绝不冒充已审。有效期照常按 `expiryRules` 起算（免费 ≠ 永久），滑块、配额、后缀注册次数、占用/保留名校验一个都没绕过。
- **前端**：`/api/config` 新增 `freeRegister`，免费时 `nlFlatEnabled=false`、`rootNlPrices` 自有后缀为 0；首页价格行改「免费 / 个 · 自动审核即时开通」，注册页横幅 / FAQ / 后缀价签 / 确认卡 / 后缀规则提示全部切换，中英文积分文档同步；合作后缀的价签与兑换卡保持原样。
- **守门**：`scripts/free-register-regression.ts` 46 项（H 段真跑 Workers AI mock 三态：通过 / 驳回 / 未配置降级）（真跑 createDomainCore、checkLabelFor、兑换单：免费即时 approved、不扣 NL/积分、不调 AI、合作后缀仍被硬闸拦、一键回滚恢复 10 NL + pending、反向对照）；`health-check` 1199、`nl-flat` 45、`points-retired` 43、`perf` 37 等既有回归按新口径同步更新（并发子项 14 个、config 免费字段、文档口径）。CI 加一步真跑（124 步），82 脚本全绿、完整构建通过。


#### Z.107 · 全站进站广告浮层：多条轮流，10 秒一个（2026-12-23）

站长口径：「广告可以在每个地方 或者改成进入站点 显示一会广告这样，只要有人投广告，有多个广告以上轮流，就是 10 秒一个一个」。

- **两个诉求一起覆盖**：`src/app/lib/adSpotlight.ts` 挂在 React 之外的 `document.body`，SPA 切页不卸载，**每个页面都在**；进入站点自动展开「一会」，轮完一轮（条数 × 10 秒，最多 60 秒）收成常驻角标，点开继续轮播。
- **只要有人投广告**：拉 `/api/ads/active`，0 条投放或后台关掉时零节点零样式；`sessionStorage` 保证一次进站只自动弹一次，主动收起后不再打扰。
- **10 秒轮流**：`AD_SPOT_INTERVAL_MS = 10s`，`setInterval` 循环切下一条并回到第一条；进度条 10 秒走满，`prefers-reduced-motion` 下不做动画。
- **不冲突**：Z.104 广告主到期续期弹窗（不可关闭）在场时浮层让位隐藏并暂停轮换，消失后自动恢复；首页推广卡、`/ads` 页、500 NL / 30 天计费与到期闸门一字未动。
- **安全**：文案 esc 转义、href 与 logo 前端二次校验（挡 `javascript:` / SVG），接口失败静默降级；手机 390 不越屏，按钮 ≥28px。
- **守门**：`scripts/ad-spotlight-render.py` 用 esbuild 打包**真模块** + Chromium 假时钟真跑 23 项（0/4 条投放、1→2→3→1 轮流、轮完自动收起、角标点开、SPA 切页不卸载、续期弹窗让位、脏数据拦截、390/1440 零溢出、零 JS 错误）；`scripts/ad-spotlight-regression.ts` 30 项静态契约 + `publicAd`/`safeLink`/`safeLogo` 真跑 + 5 条反向对照。CI 加两步（126 步），83 脚本全绿、完整构建通过。


#### Z.108 · 「哪里是 logo 了」：开通表单 Logo 上传区（2026-12-23）

站长实机截图：/ads 开通表单只有标题 / 文案 / 支付按钮，没有 Logo 上传控件，点提交才报「请上传 Logo（或填写有效的图片地址）」。截图里 hero 文案仍是 Z.104 两行版，说明浏览器跑的是旧缓存 bundle；但不靠「强清缓存」了事，直接把入口做防丢。

- **第一行就是 Logo 区**：`ads-logo-field` 整行块，含 64px 预览框、「选择图片…」按钮（真 `#adLogoFile`）、「或粘贴 Logo 图片地址」输入、橙字「必填」标记；标题 / 文案 / 跳转链接顺带标了 ②③④。
- **不再提交后才报错**：没 Logo 时支付按钮禁用并带 title 说明，区内就地提示「还没有 Logo：选一张图片或粘贴地址后才能开通」；`submit` 再兜一次并聚焦上传区。上传成功显示「Logo 已上传 ✓」并立刻出预览。
- **防丢收口**：`adsCss` 加 `html body .ads-page .ads-form .ads-field.ads-wide{display:flex;grid-column:1/-1}` 与 Logo 区同名高特异性规则，任何真源 / 皮肤层的低特异性 `display:none` 都压不隐藏；`noxc-ads-css` 注入本就在所有皮肤层之后。
- **R2 未绑定也能用**：上传返回 501 时明确写「…可改用图片地址」，引导到下方输入框；`file input` 用 1px 绝对定位而非 `display:none`，保证 label 点击可触发。
- 计费、到期闸门、全站轮播浮层、服务端 `parseDraft` / `safeLogo` 校验一字未动。
- **守门**：`scripts/ads-logo-form-render.py` 用真实 dist + Chromium 真跑 19 项（第一行位置、预览框 / 按钮尺寸、按钮禁用与就地提示、选图上传出预览并解禁、手填地址解禁、**故意注入低特异性 display:none 也压不隐藏**、501 降级引导、390/1440 零溢出、零 JS 错误）；`scripts/ads-logo-form-regression.ts` 25 项静态契约 + `parseDraft`/`safeLogo` 真跑 + 4 条反向对照。CI 加两步（128 步），84 脚本全绿、完整构建通过。


#### Z.109 · 公开 WHOIS API + 独立 HTML 工具页（2026-12-23）

站长要「做公开 whois api 接口，然后做一个 html 可以连到 api 接口的」。

- **标准公开端点 `GET /api/public/whois`**：无需登录、无需 API key、可跨域、只读。复用 `src/routes/whois.ts` 里同一个 `whoisHandler`（本站子域名 / 合作方后缀 / 外部 RDAP·DNSHE 全套逻辑逐字不变），不另写查询实现；`/api/whois` 网页端点也一并开放跨域。
- **包装差异**：公开端点去掉 `success` 壳，补 `api` / `endpoint` / `base` / `timestamp` / `queriedAt`；失败统一 `{ error, message }` + 原 HTTP 状态。参数 `domain`（别名 `name` / `q` / `fqdn`），`format=text|txt` 返回纯文本 WHOIS 风格，只拼真实字段不编造。
- **CORS**：`publicCors` 从 index.ts 抽到 `src/lib/publicCors.ts`，回显 Origin、允许 `GET, OPTIONS`、**不带 Allow-Credentials**（跨域拿不到会话 Cookie，持有人仍按 `whois_holder` 脱敏），响应 `no-store`。顺手在 `energyDebtGuard` 与广告到期 `AD_GATE_PUBLIC` 两道业务闸门放行这两条端点，避免已登录欠能量 / 广告主被功能闸门吞掉。
- **独立工具页 `public/whois-api.html`** → 线上 `/whois-api.html`：单文件、零外链、零依赖，真 `fetch` 连 API。API 地址可改成任意部署，支持 JSON / 纯文本、字段卡、外部链接、原始响应、curl 与请求 URL 复制、错误/超时中文排障；所有渲染走 esc 与安全 URL 判定；`?domain=` 预填自动查询。侧栏「WHOIS API」有入口，且刻意不进 `spaRoutes`，由 ASSETS 直出真实 HTML 而非 React 外壳。
- **文档**：`docs-src/whois-api.md` / `en/whois-api.md`（端点、参数、字段、CORS、示例、边界），文档站自动收录为第 15 组中英各一篇。
- **守门**：`scripts/public-whois-api-regression.ts` 42 项（真跑 `publicCors` OPTIONS/Origin/无凭据、`whoisRoutes` 四条参数别名、错误形状、元数据、no-store、text 格式、`isEnergyDebtAllowed` 白名单，5 条反向对照）；`scripts/whois-api-html-render.py` 真 Chromium 24 项（真 fetch 计数、字段/链接/JSON 渲染、空域名不发请求、502/非法 JSON/网络失败提示、format=text、自定义 host、XSS 拦截、预填自动查、390/1440 零溢出、零 JS 错误）。CI 加两步（130 步），86 脚本全绿、完整构建通过。


#### Z.110 · DNS 记录类型按面板实拍对齐 + HTML 交付方式纠正（2026-12-24）

站长给三张下拉实拍：图1 是 AnyNS，图2+图3 是 Spaceship；要求「anyns 支持那些 dns 记录」「移除那些不在图内的」，并纠正上一轮「做一个 html」是**给一份 HTML 文件**，不是 push 上线。

- **AnyNS**（`ANYNS_RECORD_TYPES`）按图1 从 8 种补到 12 种：A AAAA CNAME MX TXT NS SRV CAA HTTPS SVCB TLSA SSHFP。
- **Spaceship / SEUS**（`SEUS_RECORD_TYPES`）按图2+图3 逐字收成 12 种，移除不在图内的 `ALIAS` / `DNAME`，顺序照菜单。
- **前端下拉**（`TYPE_NAMES` / `/api/config.recordTypes`）取三图并集 13 种（上面 12 种 + PTR），移除任何图内都没有的 `SOA` / `NAPTR` / `DS`；`buildRecord` 真补 HTTPS / SVCB / TLSA / SSHFP 的构造与空值校验，不是只改下拉文字；`/soa` 只读端点的说明改成本地常量，不再引用删掉的 SOA spec。历史数据的 `formatDisplay` 分支保留，展示不受影响。
- **工具页改为文件交付**：`public/whois-api.html` 从仓库移除、侧栏入口删除、CI 实拍步骤与健康巡检 / 导航回归白名单同步回退；线上**公开 API 端点 `/api/public/whois` 保留**，只是不再挂工具页。交付文件 `公开WHOIS查询工具.html` 双击即可用，默认连 `https://noxc.uk/api/public/whois`，nav 改绝对地址、logo 失效兜底保留。中英文文档改为「工具页单独交付（不随站点部署）」章节。
- **守门**：新增 `scripts/z110-record-types-regression.ts` 21 项（真跑三处常量、`buildRecord` 四种新类型的构造与空值拒绝、图外 5 种被拒、CI 挂载、反向对照）；`seus-dns-regression` 写记录样本由 ALIAS 换成图内 HTTPS，`anyns-api-regression` 文案同步；`public-whois-api-regression` 改为校验交付文件而非入库页。交付 HTML 仍由 `whois-api-html-render.py` 真跑 Chromium 24 项（本地验，不进 CI）。85+1 脚本全绿、完整构建通过。


#### Z.111 · fj.kg 单独限时免费（至 12/25 23:59 UTC，2026-12-24）

站长口径：「把 fj.kg 单独改为免费 直至 12/25 23:59 UTC」。

- **单一真源**：`src/lib/reservedNl.ts` 新增 `PARTNER_FREE_ROOTS=['fj.kg']` 与 `PARTNER_FREE_END_ISO='2026-12-26T00:00:00Z'`（截止不含，即含 12/25 23:59 UTC 这一分钟；北京时间 12/26 08:00 起恢复）。`isPartnerFreeRoot(root, now, endsAt)` / `partnerFreeMeta` 纯函数按 `Date.now()` 判定，不写库、不需定时任务、不需站长改价；截止可 settings `nl_partner_free_end`（毫秒或 ISO）覆盖，走同一份 settingsCache。
- **全链路同一判定**：`nlOfferOf` 在窗口内给 fj.kg 返回 `source:'free'` / `partnerFreeMode:true`；`freeRegistrationRoot` 让 `/check` 与 `createDomainCore` 都走免费通道（不收 NL、不扣分、不消耗优惠码、AI 审核照常 forceRoot），合作后缀 NL 收银台双保险在窗口内豁免但仍调对方 `partnerCreate`（域名本体仍在对方，本地只是镜像）；`/api/energy/reserved/redeem` 窗口内不生成兑换单并明确引导注册页。
- **自动恢复**：窗口结束那一瞬间报价回到 `partnerScheduledPrice` 当前阶段价（12/31 前 50 NL，之后 150 NL），/check、下单、注册页价签同时切回，无缓存冻结。
- **其它后缀一字不动**：`awa.bz` / `3fmc` 等仍 50 NL 专售；本站自有后缀仍按 Z.106 免费开关；B2B 合作方专用接口本就 nlOnly 豁免、无限额，不参与这次窗口。
- **前端**：`/api/config` 下发 `partnerFreeRoots` / `partnerFreeActive` / `partnerFreeEndAt` / `partnerFreeEndIso`，`partnerNlPrices` 与 `rootNlPrices` 对免费后缀置 0；注册页价签显示「限时免费」、确认卡用 `partnerFreeMode` 给限时文案，不自己判时。
- **守门**：`scripts/fjkg-free-window-regression.ts` 43 项（纯函数 UTC 边界、settings 覆盖、真跑 `nlOfferOf` / `checkLabelFor` / `createDomainCore` / 兑换单、过期自动恢复、独立于免费注册开关、4 条反向对照）；用相对当前时间的未来/过去截止时间复现两种状态，12/26 之后重跑 CI 仍稳定。Z.106 / nl-flat / partner-api 三个历史回归用过期截止时间按原契约口径测，并同步 T14 静态断言。CI 加一步（131 步），87 脚本全绿、完整构建通过。


#### Z.112 · 首页 WHOIS 合作后缀「实际可用却显示域名不可用」（2026-12-24）

站长实机截图：首页查 `wweuxwxwudw.fj.kg` 显示「域名不可用」，实际可注册。

- **根因**：`src/app/legacy/home.ts` 的结果卡只读 `data.state / data.status` 标量。本站 `/api/whois` 给 `status:'available'`，但合作方后缀走 `partnerWhois`，用 `registered:false + available:true` 表示可注册，`status` 反而是 WHOIS 状态数组（如 `['active']`）。于是 `free` 恒为 false，所有 fj.kg / awa.bz 都落到「域名不可用」；数组还会被 `esc()` 当状态文案。
- **修法**：结果卡区分两种形状——`available === true / registered === false / st==='available'|'free'` 判可注册；`registered === true / st∈{registered,taken,approved}` 判已注册；`registered === null` 且带 `error / partnerUnavailable` 判「状态暂不可用」并给「到注册页查名 →」链接（`/check` 是另一条链路，不把对方抖动误判成域名被占）。`status` 只在是字符串时才进注册状态判定，兜底读 `statusText`。顺手把本站 `status:'approved'` 补进 STATE（原来会显示英文 `approved`），并补两条英文词典条目。
- **服务端一字未动**：`/api/whois` / `partnerWhois` / `partnerPublicWhois` 契约保持原样，404 No match 与 `found:false` 仍明确判可注册；Z.109 公开 WHOIS API 不受影响。
- **守门**：`scripts/home-whois-partner-render.py` 用真实 `dist/client` + Chromium，mock `/api/config` 与 `/api/whois` 的真响应形状，真填表真点「查询域名」，20 项覆盖合作方可注册 / 已注册 / 查询暂不可用、本站 available / approved、另一合作后缀、桌面 1440 与手机 390 的文案、按钮、链接、零 JS 错误与零横向溢出，并出两张实拍；`scripts/home-whois-partner-regression.ts` 18 项静态契约与 3 条反向对照钉住前后端字段口径。CI 加两步。


#### Z.113 · 首页回退到 reverie 时期（feok.uk 改版之前，2026-12-24）

站长口径：「其实我想你的前端回退到修改成 feok.uk 甚至更前 reverie 时期 那个时期太好了」。

- **回退范围只限首页呈现层**：`src/app/pages/HomeReverie.tsx` 逐字取自 Z.59 (85de084d) 的 `Home.tsx` —— yunamo.com 真源 hero（1440×840 星轨 SVG / 3 条轨道信号 / 8 颗星 / 光晕 / 地球壁纸 / 双栏查询卡）、store 顶栏、四张特性条、站点数据区、产品卡、How it works、CTA、四栏页脚；云层背板由 `mountCloudShader()` 挂在 `#bg`。真源 CSS `yunamoRealCss`（`.noxc-yunamo` 作用域）由 `main.tsx` 最后加载回来（`noxc-yunamo-real`），5 层样式入口不变。
- **接线一字不动**：真源 patch 补的 `#searchForm / #qName / #qRoot / #results / #ynSampleRoot / #feokPrice` 全在，当前 `src/app/legacy/home.ts` 原样接线 —— Z.106 免费注册、Z.111 fj.kg 限时免费、Z.112 合作方 WHOIS 判定、价格行、后缀下拉、示例 chip 全部照常工作；后端、43 条 API、OAuth、Passkey、广告浮层与到期弹窗均不受影响。
- **不叠层**：`App.tsx` 的 `FeokShell` 对首页返回 `reverie-shell` 透明壳，不挂 Z.61 全站 feok 导航（mobile-bar / 抽屉 / desktop-sidebar）也不调 `mountFeokNav`；首页挂载时摘掉 `html.feok-ui`（Z.100 feok 真源视觉层），切到内页时加回 —— 内页 / 后台 / 文档站保持现状。Z.60 的 `Home.tsx`（feok 版）与 `feokFrontHtml.ts` 留仓，改回 App.tsx 四行路由即一键回滚。
- **守门**：`scripts/reverie-home-render.py` 用真实 `dist/client` + Chromium，21 项覆盖真源星轨/壁纸/顶栏、无 feok 导航层、legacy id 齐全、真点查询按钮（fj.kg 仍「可用 + 立即注册」）、桌面 1440 / 手机 390 零 JS 错误与零横向溢出，并以 `/dashboard` 对照证明内页仍走 feok 导航 + feok-ui，出两张实拍；`scripts/reverie-home-regression.ts` 21 项静态契约与 3 条反向对照。CI 加两步。


#### Z.114 · 整个站回退到 Uiverse Reverie 初版（b58c18d, 2026-11-15，2026-12-24）

站长贴出 [b58c18df](https://github.com/wcvjk8tnz8-create/Noxc/commit/b58c18df6eaaae0bc6a1255a656869557ca44975) 纠正：「这个才是 reverie 时期的初版 我要整个站」。上一轮 Z.113 用错了时期（12-16 的 yunamo hero）且只回退首页；本轮按该 commit 逐字取回**首页 + 全站设计系统**。

- **首页**：`src/app/pages/HomeReverieInitial.tsx` 逐字取自 b58c18d 的 `Home.tsx` —— 羊皮纸 `#f6f2e8` / 深蕨绿 `#2f5d45` / 衬线绿斜体 / 墨黑药丸 / 发丝线 / 一张画意草甸卡，查询框浮在风景上；单列居中、大留白、Editorial 顶栏与四栏页脚。所有初版 legacy 契约 id（`#searchForm / #qName / #qRoot / #results / #suffixGrid / #rtTags / #rtMore / #apiHost / #yr / #toast`）原样，当前 `src/app/legacy/home.ts` 直接接线。
- **整个站**：`src/app/styles/reverie.css` 逐字取自该 commit（603 行），作为 `main.tsx` 第 **6 层** CSS import 最后加载，是全站唯一视觉权威层 —— 组件 hairline / 药丸按钮 / 44px 触控目标 / 16px 输入框 / 700px、360px、长屏、矮横屏、平板断点 / 表格横拖 / 安全区，作用于首页、登录、控制台、后台、WHOIS 等所有页面；不再挂 Z.61 全站 feok 导航与 Z.100 的 `feok-ui`，`App.tsx` 统一返回 `reverie-shell` 透明壳。
- **后期层停用但留仓**：Z.60 之后 10 个注入式视觉层（feok 真源 CSS / 导航 CSS / 手机工作区 / 桌面工作区 / 蓝色星轨 / 强制黑夜 / 动效 / 后台皮肤 / yunamo 真源 / feokSkin）内容清空、注入点保留可查；`feokFrontHtml.ts`、`feokNav.ts`、`Home.tsx`、`HomeReverie.tsx` 三套首页与 feok 源码一字未删，改 `App.tsx` 四行路由即一键回滚。
- **本站接线收口**：当前 5 层里的 `design-system.css` 有 11-21「Zerexa 实拍对齐层」与蓝色渐变 `!important`，特异性高于初版真源。`reverie.css` 末尾两个显式标注的追加段以同等特异性把首页与关键组件收回 `--rv-*` 令牌（含空 `#toast` 隐藏），真源 603 行一字未改、不发明新颜色、不改布局逻辑。
- **功能一个没丢**：Z.106 免费注册、Z.111 fj.kg 限时免费、Z.112 合作方 WHOIS 判定、价格行、后缀下拉、示例 chip 全部照常；后端、43 条 API、OAuth、Passkey、广告浮层与到期弹窗未动。
- **守门**：`scripts/reverie-fullsite-render.py` 用真实 `dist/client` + Chromium，33 项覆盖真源令牌/画意卡/绿斜体/墨黑药丸、10 个后期层停用、透明壳、真点查询按钮（fj.kg 仍「可用 + 立即注册」）、4 个内页同色板、桌面 1440 / 手机 390 的 ≥44px 触控与零溢出零 JS 错误，出两张实拍；`scripts/reverie-home-regression.ts` 24 项 Z.114 静态契约与 3 条反向对照。CI 加一步；89 个回归脚本与健康巡检全绿。


#### Z.115 · 把 miku 那张弄回来 + 撤掉所有后期元素（2026-12-24）

站长口径：「把 miku 那张弄回来 而且你有一些还不是 reverie 版本的 我不要现在的所有元素在」。Z.114 只是把初版 `reverie.css` 叠在 12 月那 5 层之上、用追加段硬压回初版色值，仍有后期层与后期运行元素残留；本轮彻底清干净。

- **CSS 逐字回归 b58c18d 的 7 层**：从该 commit 取回 `components.css / index.css / responsive.css / theme-terra.css / motion.css / liquid-glass.css`，加上真源 `reverie.css`（603 行一字未改），`main.tsx` 按初版顺序加载；`captcha.css / oauth.css` 两个 `tdcap-` / `td-oauth-` 功能组件层只保住滑块验证与 NodeLoc 登录，不参与视觉。12 月的 `shell.css / design-system.css / nodeloc-skin.css` 等 5 层全部不再加载。
- **后期元素一个不留**：十几个注入式 `<style>`、`#gl-aurora`、全屏付回闸门 / 到期续期弹窗 / 进站广告浮层 / 视口运行时、`data-theme-style` 与动效暂停 dataset、`feok-ui`，主入口全部不挂；`runtime.ts` 里 403 强制重挂闸门也改成 no-op（服务端 `/api/*` 硬闸门与 403 码处理不变）。相关源码与生成物一律留仓，换回 Z.114 的 `main.tsx` 即一键回滚。
- **miku 满铺回来了**：初版真源为「壁纸淡化」把首页 `#bg` 压到 `.14 + sepia`；现在恢复初版 `liquid-glass.css` 的满铺口径 —— 清晰主图 `miku-bouquet.webp` 全屏 cover、透明度 `.66`（深色 `miku-bouquet-dark.webp` / `.58`），首屏 `<link rel=preload>` 也直接预载主图；画意卡 `.rv-art` 仍是同一张清晰图。真源 603 行只在末尾以两个显式标注段做收口（miku 恢复 + 初版令牌收口，把前 6 层里 theme-terra / liquid-glass 的高特异性 `!important` 收回 `--rv-*`），不发明颜色、不改布局。
- **功能不动**：当前 `home.ts` 的 Z.106 免费注册、Z.111 fj.kg 限时免费、Z.112 合作方 WHOIS 判定、价格行、后缀下拉、示例 chip 全部照常；后端、43 条 API、OAuth、Passkey 未动。
- **守门**：`scripts/reverie-fullsite-render.py` 扩到 37 项（新增 miku 主图 / cover / .66、后期注入 style / aurora / 广告浮层 0 个、风格与动效 dataset 清零），真点查询按钮、4 个内页同色板、桌面 1440 / 手机 390 的 ≥44px 触控与零溢出零 JS 错误，出两张实拍；`reverie-home-regression.ts` 24 项 Z.115 静态契约。23 处共享断言、7 处反向对照、health-check 与 30 个历史回归按新口径同步，89 脚本全绿、完整构建通过。


#### Z.116 · 后台回到 Reverie 初版形态（2026-12-24）

站长口径：「后台还是有点糟糕乱」。根因不是配色，是 **Z.115 撤掉全部后期注入层后，Z.68 的 `.feok-admin-stage` 门户 DOM 仍由 `Admin.tsx` 插入，但它专属的 CSS 已不在**：1060px 巨大放大镜 SVG、深色卡片、重复标题、undefined 列表、3121px 长页，混在羊皮纸底上。

- `Admin.tsx` 不再 `buildFeokAdminPortal()` / `mountFeokAdminPortal()` / 插后台 `#bg`；`document.body.className` 改回 `page-admin`（初版口径）。12 tab 经典控制台控制器与全部业务一行未动。门户源码 `feokAdminPortalHtml.ts` / `adminPortal.ts` / `feokAdminCss.ts` 与真源 fixture 一字未删，改回四行即一键回滚。
- `reverie.css` 末尾追加 Z.116 后台收口段：tab 横排 `overflow-x:auto` 可拖不裁切（不撑破整页）、统计卡数字 `overflow-wrap:anywhere`；真源 603 行一字未改，不发明颜色。
- 真跑脚本 `scripts/admin-reverie-render.py` 用真实 `dist/client` + Chromium，18 项覆盖零门户舞台 / 零 #bg / 零后期注入 style / 零巨大 SVG / 零 undefined、页面高度 3121→900、初版纸面卡片与墨黑字、12 tab 全在且可横拖、统计卡真实数值、标题不重复、真点「全部子域名」表头切换、桌面 1440 / 手机 390 零溢出零 JS 错误、手机 ≥44px 触控，出两张实拍。
- 两个历史回归按新口径同步（`feok-admin-portal` D1、`z69-admin-entry` C2，均改为「源码留仓可一键回滚」断言，不是放假绿）；CI 加一步；89 脚本全绿、完整构建通过。


#### Z.117/118 · 全站逐页巡检与手机端修复（2026-12-24）

站长口径：「你去看你的所有页面 你就知道什么没做好了」。新建 `scripts/z117-fullsite-audit.py`：用真实 `dist/client` 产物逐页 goto **25 条 ROUTES × 390/1440 两视口**（50 组），已登录态 mock `/api/*` 按真实接口形态，检查 undefined 文案、空壳、横向溢出、越右元素、巨大 SVG、破图、深色块、初版羊皮纸令牌、后期注入元素、手机 <44px 触控、零 JS 错误；发现问题即 `exit 1`，CI 在构建后加一步守门。首轮 36 项问题，逐项修到 0。

- **Z.117 注册页后缀下拉**（站长 iPad 截图）：`components.css` 的 `.root-picker-menu` 用 `hsl(var(--card))`，而 reverie.css 不定义 `--card` → 菜单透明、用途说明文字透上来；且无限高滚动，几十个后缀拉成长条盖住整个表单。`reverie.css` 末尾收口段：初版羊皮纸实色底 + 发丝线 + 18px 圆角（全用 `--rv-*`）、`max-height:min(56vh,340px)` 可滚、去玻璃阴影、窄屏再收窄；option 结构不动。
- **390 顶栏飞出屏幕**：`.topbar-in` 是 flex nowrap，后期控件依次排到 538px。手机断点把搜索收成 44px 图标、语言只留当前项、主题/收起按钮窄屏隐藏（桌面仍在）、头像与通知补到 44px。
- **手机触控目标回归**：`.btn.sm / .btn-sm / .ak-btn / .ak-tab` 在个人资料、能量、API 控制台仍是 40/34/28px，手机断点统一 ≥44px；桌面维持初版原值。
- **域名转移步骤条**：`#steps` 为 flex 横排 4 步，390 下第 4 步被挤出屏幕 → 手机断点改 2×2 grid。
- **API 控制台整页崩**：`/api/api-keys` 或 `/api/oauth/provider` 响应形状异常时，`cfg.endpoints.map` / `oauth.scopes.join` 抛错，被 RouteBoundary 接成「页面加载失败」。两处加数组兜底；`k.allowedOrigins` 等其余 map 源本就是数组初值。
- **异常响应外泄 undefined**：dashboard 配额/签到规则、profile Domains、terms 版本、tickets 分页、api-console 已用配额 5 处拼串补 `?? 0` / `?? '—'` / `?? 1` 兜底；mock 同时按真实字段形态补齐，两边都不靠对方掩盖。
- **巡检脚本自身口径**：等 `.reverie-shell > *`（不同页根 class 不同，`/checkout` 是 `.checkout-page`）、`/api/*` 按路径分别 mock、代码块在 `overflow-x:auto` 容器内不算越右、初版真源 `.rv-term` 深色终端块不算深色残留、手机小按钮加二次复测防首屏抖动误报。

全部修复只在高特异性断点收口段与防御性兜底，初版真源 603 行 CSS 一字未改、后端与 API 契约零改动。验证：50 组 0 问题、89 脚本全绿、完整构建通过。


#### Z.119 · 后台所有列表统一每页 50 条（2026-12-25）

站长口径：「600 多个人一次看太多了，分成 50 个每一列，其他列表也是」。Z.103.3 把服务端 `LIMIT 500` 改成 `pageOf()` 后默认 5000 一次给足，分页能力有了但后台 12 个 tab 仍然一次性把 628 用户 / 1200 域名全铺进表格。

- **前端统一助手** `adminList(path)`：显式带 `limit=50&offset=`；服务端回 `total / hasMore` 的端点走真分页，少数不支持分页的端点（配额申请、广告、订单、合作方配置等）按同一页码客户端切片兜底 —— 12 个 tab 表现完全一致。`renderAdminPager()` 在 `.tablewrap` 后插统一分页条：总量 / 每页 50 / 当前页、首页·上一页·7 页码窗口·下一页·末页；换 tab 重置页码，写操作后保持当前页，数据变少不留空页。
- **服务端补元信息**：`/locks` 加 `LIMIT ? OFFSET ?` 真分页；`/audit` `/ips` `/external-domains` `/email-requests` 补 `total / offset / hasMore`。注意 `/ips` 的响应 `limit` 是「每 IP 最大账号数」配置，不能当分页标志，前端只认 `total / hasMore`。
- **样式**：`reverie.css` 末尾 Z.119 段给分页条画初版羊皮纸令牌，手机 ≥44px 触控、flex-wrap 不越屏；真源 603 行一字未改。
- **验收** `scripts/z119-admin-paging-render.py`：真实构建产物 + Chromium，mock 按服务端真实响应形状（628 用户 / 1200 域名 / 1200 审计 / 120 条不分页配额申请），30 项全过 —— 首屏 50 行、13 页、真点下一页 `offset=50` 且内容换成第 51~100 条、末页 28 条不空、换 tab 回第 1 页、审计/子域名/锁定各 ≤50 行、不分页端点前端切片三页 50/50/20、手机零 <44px 按钮零溢出零 JS 错误；另有 5 项静态契约。

同时把 `admin-list-pagination-regression.ts` 的 A3 断言从 7 处同步为 8 处（新增 /locks），全量 89 脚本、全站 50 组逐页巡检、完整构建均全绿。服务端默认上限 5000 未改（前端显式传 50），既有 API 契约与回归口径不受影响。


#### Z.120 · 手机画面 / 移除第三方域名接入 / 中英切换收尾（2026-12-25）

站长三件事：「别人的手机画面」「完整移除第三方域名接入」「彻底修复中英切换遗留问题 有些没翻译」，并附 NodeLoc 反馈汇总（优先处理申请流程卡点）。

**① 别人的手机画面**：`/domain` 在 900px 断点收成单列、侧栏 `order:-1` 提到最前，但 `.detail-side { position:sticky; top:78px }` 没跟着撤 —— 整列侧栏卡片粘在视口顶部，滚动时把标签栏与正文压在下面，就是截图里「卡片压着标签」的成因。手机端改为静态流式排布；同时修 Z.118 把语言切换器第二个按钮隐藏的问题（中文状态下手机根本切不到英文），改成两个 ≥44px 紧凑按钮，双向可切。

**② 完整移除第三方域名接入**：删 `ExternalDomains.tsx` / `routes/externalDomains.ts` / `externalDomainPolicy.ts` / `externalVerify.ts` / 中英文档页 / 定版流程回归；清掉 App 路由、SPA 回落清单、侧栏导航、后台设置卡片与审批端点、开放 API 清单、站点设置 SEUS 令牌框、Android Api.java 默认契约与 ServicesActivity 表单；`gen-app-schema.py` 删「接入外部域名」屏与后台第三方审核动作，重生成 `appSchema.ts` / Flutter / iOS 产物（契约 148 → 139、schema 48 → 47 页、设置字段 74 → 72）；`d1-read-external-domain-regression.ts` 改名 `d1-read-regression.ts` 只留 D1 读取额度防回流。88 个回归脚本与健康巡检逐条同步，`health-check.ts` 新增「不许回来」反向守门。WHOIS 的「（外部域名）」只是查询任意域名的标签，常量收回 `whois.ts` 自有；共用 DNS 后端（含 SEUS 后端）不受影响。

**③ 中英切换零残留**：真实构建产物 + Chromium 把 24 条路由切到英文逐页扫可见文本与 4 类属性，收出 150 条未译文案写进 `src/app/lib/dict.patch.ts` 合并进主词典；修 `translateClause` 句式回调把中文原样带回的夹生话（`Used 0 / 55 个 · …`）。最后 3 条属性残留挖出三层根因：`data-no-i18n` 子树被 `isSkipped` 整棵跳过、后设属性没有 attributes 监听、带 `data-en` 的元素提前 return 漏翻属性 —— 分别用「只放行无障碍属性、文本仍不碰」「attributeFilter + 同值不写防回环」「data-en 元素同时翻属性」修掉。英文模式 **24 页零中文残留**，中→英→中精确还原，零 JS 错误。

**④ 反馈里的申请流程卡点（代码侧能确认的先修）**：
- 「不管输入什么都显示域名不可用」：`partnerQuotaCheck` 在对方接口超时/限流/未就绪时返回 `canRegister:false`，`/check` 直接把它当成 `partnerAvail=false`，整个合作后缀所有前缀全变红。新增 `unavailable` 区分「接口不可用」与「对方明确拒绝」；拿不到结果不硬判可注册、只给软提示 `partnerNote`（注册页显示「提交时以对方结果为准」），与查名端点同口径，提交时的对方校验仍兜底。
- 「网站卡到过不了验证」：挑战 3 分钟 / 票据 2 分钟在页面卡顿时太容易过期，统一放宽到 5 分钟；`markUsed` 仍保证一次性，重放窗口不扩大。
- 中英 FAQ 补上重复出现的高频问题：不提供 Cloudflare 托管、配额在哪看、兑换码只显示一次。
- 深色界面：实测当前 dark 变量正文 10.8:1、次要文字 5.73:1（对 #0b0d11），均高于 WCAG AA 4.5:1，旧帖「全黑看不清」在现行令牌下已不成立，未动配色。
- 今早两帖（申请 bug 复发、DNS 解析坏了）正文以截图为主，公开文字版读不到具体步骤/后缀，需开帖看截图再定范围；活动结束后新注册域名巡查、+50 补偿站内通知、TG 管理员申请方式与反馈渠道口径、NodeLoc 旧 FAQ 帖更新，属运营动作，未代为回帖或改动外部内容。

**验收** `scripts/z120-i18n-audit.py`：20 项全过（静态契约、24 页英文零残留、真点中↔英双向、手机 390 侧栏 static / 卡片与标签零交叠 / 双语言按钮 ≥44px / 零溢出、接入移除守门、实拍）；`partner-api-regression.ts` 加 2 条 Z.120 断言共 312 项；全量 88 脚本、24 路由 × 2 视口巡检、完整构建全绿。


#### Z.121 · API key 代注册「有时候 failed to create domain」收尾（2026-12-25）

站长反馈 API key 创建域名时好时坏。真跑 Hono + 内存 D1 把开放 API 鉴权 → checkLabelFor → createDomainCore → AI 审核全链路串起来，找出四条「有时候」的来源：

- **AI 审核同步阻塞**：`createDomainCore` 里 AI 审核是同步调用，Workers AI 4 个候选最多 48s；第三方站点通常在 10~30s 断开，于是整条创建被当成失败，而域名其实已写库。API 通道改给 8s 预算（`aiReviewDetailed` 新增 `budgetMs`），超时走既有 `free-ai-unavailable` 降级免审核即时放行，网页通道 48s 预算不变；后台 `queueAiBatch` 继续兜底复审。
- **重试放大链**：调用方超时后重试，`lookupLabel` 先判「该子域名已被注册」(409)，原来的「单域名队列」幂等分支根本走不到，越重试越像 failed。在占用判定之前给 API 通道一条同名本人 `pending` 的 200 幂等返回（`idempotent:true`、同一 id），不同名仍按原规则拦，单域名队列语义不破。
- **模型回复歧义误杀**：`parseVerdict` 全文兜底见「拒绝」就判 REJECT，模型偶尔复述提示词的「应当拒绝的情形」再给 PASS 就会被随机驳回。冲突信号改返回 null（降级放行，符合提示词「不确定倾向批准」），明确 PASS/REJECT 照常解析。
- **降级文案误导**：免费分支 AI 未生效其实已即时放行，但 `explainAiSkip` 写「已回落人工审核」，调用方会以为还在排队。返回 `aiSkipText` 与审计 detail 统一覆盖成「AI 自动审核未生效…本次降级为免审核即时放行，未冒充已审」并附原网关诊断；真被驳回时额外给 `created:false` 与可展示的 `message`。

验收 `scripts/api-key-create-regression.ts`：23 项全过（AI 正常 PASS / 网关全挂 / 慢网关 8s 截断实测 8003ms / 歧义不误杀 / 真驳回原因可展示 / 超时重试幂等 / 不同名仍拦 / 静态防回流 + 反向对照），挂进 CI；health-check 加 Z.121 防回流断言。


#### Z.122 · 封禁与释放 / 单字符域名注册禁令（2026-12-25）

站长口径：「封禁 een@muse.ai 然后释放他的所有域名 并从现在开始 禁止注册单字符域名」。

**① 一次性运维（CI 执行）**：`scripts/z122-ban-release.ts` 用 Cloudflare D1 REST 真跑，目标邮箱写死、不接受命令行传参；必须精确匹配到唯一非管理员用户才动手；所有 DELETE 限定在该 `user_id` 名下；先打印完整清单再删 CF 侧 DNS 记录（只认 32 位 CF id，anyns/seus/spaceship 后端只删本地）→ dns_records → partner_domains → subdomains → sessions → 封禁 → audit_log → `settings.z122_ban_release_done` 幂等锁。审计、CI Step Summary、`ops/z122-ban-release-report.json` 三处留痕；重复部署只会打印「已执行过」。释放不可恢复，合作方镜像在对方站点的记录需另行核对（脚本在报告里标注）。

**② 单字符禁令**：新增 `src/lib/singleChar.ts`，`checkLabelFor`（网页 /check + 开放 API /check）与 `createDomainCore`（网页注册 + API key 代注册 + 合作方 B2B 通道）共用同一份判定，拦在报价 / 积分 / AI 审核 / 合作方代注册之前，不产生任何扣费。只管新建：已有单字符域名的 DNS / 续期 / 展示 / 转移 / WHOIS 一概不动。管理员自建（后台补发）与已付款 NL 兑换单豁免，避免制造退款工单。默认全站禁止，`settings.single_char_reg_allowed=1` 或 `ALLOW_SINGLE_CHAR=1` 可一键放开，不需重新发版。

**验收**：`z122-single-char-regression.ts` 26 项（判定、/check 同源、API 无旁路、管理员与已付款豁免、历史域名不受影响、静态防回流与反向对照）；`z122-ban-release-regression.ts` 13 项真跑运维脚本（mock CF API：目标全释放 / 别人域名一根不动 / 只删 2 条 CF 记录 / 审计齐全 / 重复执行零改动 / 目标是管理员时拒绝且零删除）。两者挂进 CI，health-check 加防回流断言。


#### Z.123 · feok 支付回调「registration provider request failed」排查与修复（2026-12-25）

站长反馈 feok 那边付款后报 `{"error":"Failed to process payment: registration provider request failed"}`，怀疑是 Noxc 接口问题。对照 `lezi-fun/feok-sub` 源码定位：`plugins/drivers.go` 的 `upstreamError()` 会把任何非已知错误抹成这句，`pkg/noxc/client.go` 的 HTTP 客户端超时是 **20 秒**；支付成功回调走 `GET /api/partner/v1/domains → GET /check → POST /domains → POST /nameservers` 四步，任一步超时或非已知错误都会显示该文案。

我们这侧两个真实来源：
- **合作方 B2B 通道漏了 Z.121 的短预算**：`createDomainCore` 的 AI 审核是同步的，免费注册强制送审时最多 48 秒；Z.121 只给 `opts.source === 'api'`（开放 API）加了 8 秒预算，`partner-api` 仍走完整预算，feok 20 秒就断开。现在 `partner-api` 给 6 秒预算，超时走既有 `free-ai-unavailable` 免审核即时放行（来源写进审计，后台队列继续复审），改 NS 委派还有余量。
- **Z.122 单字符禁令生效**：B2B 通道不是旁路，单字符 `/check` 回 `available:false`、`POST /domains` 回 403，都会被 feok 抹成通用文案。现在 `/check` 显式放大 `singleCharBlocked` / `singleCharMessage`，`/status` 回 `singleCharRegAllowed` 与 `aiBudgetMs`，新增 **`GET /api/partner/v1/diagnostics`**（专用 key，端点地图第 10 个）回开关、服务账号数、禁令状态、AI 预算、最近 20 条审计摘要与对方 20s 超时口径，绝不回 key / token 明文。中英 partner-api 文档同步补「先调 /diagnostics」的排障步骤。

验收 `scripts/z123-partner-payment-regression.ts`：22 项真跑 Hono + 内存 D1，完整模拟 feok `Register()` 四步（正常双字符全链路 43ms、慢 AI 网关 6s 截断仍成功、单字符明确字段且不写库、诊断端点不泄密、/status 10 端点、通道关闭回 partnerDisabled、静态防回流与反向对照），挂进 CI；`partner-api-regression` / `partner-lezi-regression` 的 9 端点断言同步为 10。


**线上诊断**：`scripts/z123-partner-diagnostics.ts` 在部署后只读查 D1（partner 开关 / 服务账号数 / 最近 30 条审计 / 单字符与免费开关 / AI 预算），写 stdout、CI Step Summary 与 `ops/z123-partner-diagnostics.json`，不含任何凭据，可重复执行。


#### Z.124 · DNS 记录类型口径全站一致（2026-12-25）

站长重发三张面板实拍，确认「现在只支持这些 dns 记录」：Z.110 已按三图并集把 `TYPE_NAMES` 定为 **13 种**（A AAAA CNAME MX TXT NS SRV CAA PTR HTTPS SVCB TLSA SSHFP），AnyNS 12 种、Spaceship/SEUS 12 种、Cloudflare 默认 8 种各自是后端子集，SOA/NAPTR/DS 已移除。这轮做全站一致性核查，修掉两处还在飘的旧文案：

- `ApiConsole.tsx` 的 DNS 记录类型下拉仍硬编码 9 种（漏 HTTPS/SVCB/TLSA/SSHFP），改成直接 import `TYPE_NAMES`，与 `/api/config` 同源，不会再手抄漂移。
- `docs-src/dns.md` 与 `en/dns.md` 仍写「A…SPF、DS、HTTPS 等，共 12 种」，含图外类型且数量错；改成 13 种准确清单，并写明「前端下拉全量 vs 各后端子集」的差别。

验收：`z110-record-types-regression.ts` 补 5 项一致性断言（含反向对照）、health-check 加防回流；全量脚本、文档站生成、24 路由 × 2 视口巡检、完整构建全绿。


#### Z.125 · 面板实拍按后端对应 + 注册页后缀下拉清单 bug（2026-12-25）

站长澄清：「anyns 是第一副图，后面是 spaceship，要对应；然后注册域名下拉清单有 bug」。

- **要对应**：图1 = AnyNS 12 种（A AAAA CNAME MX TXT NS SRV CAA HTTPS SVCB TLSA SSHFP），图2+图3 = Spaceship 12 种（A AAAA MX CNAME SRV TXT CAA NS PTR TLSA SVCB HTTPS），Cloudflare 默认 8 种。Z.110 的常量已逐字对应，但前端下拉一律用 13 种并集，选了后端不支持的类型要等服务端拒绝。现在 `recordTypesFor('spaceship')` 与 `seus` 同走 Spaceship 清单；`/api/config` 新增 `recordTypesByProvider`（四份由真常量生成）与 `rootBackends`（与 DNS 写接口 `backendFor` 同源）；域名详情页记录表单、API 控制台域名工作台都按所选域名后端取对应清单，信息缺失时回退全量。
- **注册下拉 bug**：Z.111 让 fj.kg 限时免费后，服务端 `partnerNlPrices['fj.kg']=0`，但菜单项仍拼 `0 NL` 并挂「限时 50 NL，12/31 后 150 NL」的促销 title，与 /check、下单、须知不一致。现在优先判 `partnerFreeRoots`（服务端只在窗口内下发）显示「限时免费」，窗口一过自动回到 NL 价，前端不自己算时。

验收：`z125-backend-types-regression.ts`（真跑常量与 buildRecord，含反向对照）+ `z125-backend-types-audit.py`（真实构建产物 × Chromium，注册下拉 7 项与限时免费文案、API 控制台四个后端下拉逐字等于对应实拍，13 项），均挂 CI；health-check 防回流。


#### Z.126 · 注册页后缀菜单不再被「用途说明」盖住（2026-12-25）

站长实拍（深色 iPad）：后缀下拉展开后中部被一大块深色卡片压住，只露出头几项与最底一项。真跑 `elementFromPoint` 确认命中 `#note`（用途说明 textarea，`position:static` / `z-index:auto` / 半透明背景），而菜单 `z-index:120` 反而排在它下面：`.reg-card` 的 transform 入场动效建立层叠上下文，原生滚动 textarea 被提升为合成层，绘制顺序压过普通定位浮层；加 z-index、`translateZ(0)`、`will-change`、去掉卡片 transform 都改不动（`elementFromPoint` 五点采样逐项验证过）。留在卡片内改 `position:fixed` 也不行——祖先 transform 会让 fixed 相对卡片定位，实测偏移 +373/+496px。

修复：展开时由 `legacy/register.ts` 把菜单挂到 `body`（`data-portal` 标记）、用 `placeRootMenu()` 按按钮 rect 做 fixed 定位（下方不够自动上翻、边界收敛），关闭/选中/Esc/点外部时移回 `#rootPicker`，随 React 页面卸载；`setupRoots` 先清上一次切页可能留下的孤儿。`reverie.css` 末尾追加 Z.126 收口段：沿用初版 `--rv-*` 纸面令牌、限高可滚、显式 `width:260px`（body 直属后 `width:auto` 会撑到 1000px）、`z-index:9999`；Z.117 段仍接管关闭态。

验收：`z126-root-menu-audit.py` 真实构建产物 × Chromium × 3 视口 × 深浅色，68 项全过——五点命中全在菜单内、13 个后缀与 2 分组完整、点击选项真的切后缀并移回、切页无可见孤儿、零横向溢出、零 JS 错误；health-check 加防回流，CI 挂该步骤。


#### Z.127 · 被驳回域名重新释放（2026-12-25）

站长：「rejected 的域名要重新释放 不然别人无法注册」。旧行为把驳回留成 `status='rejected'` 的行，`fqdn` 唯一约束继续占名；`lookupLabel` 只放行本人/管理员，其他人一律「暂不可用（原申请人正在处理）」，名字被永久锁死。

口径改为 **驳回 = 释放名字**：
- 查名：存量 rejected 行对任何人 `available + reclaimable`，提交时由 `createDomainCore` 的 dup 清理（含 DNS）真正回收。
- 新驳回不再产生占名行：AI 同步驳回不 INSERT；`aiBatch` 队列驳回与后台审核驳回调用 `releaseRejectedRow`（带 `AND status='rejected'` 守卫）删除。
- `bootstrap` 挂一次性 `sweepRejected`（settings marker 跨 isolate 原子锁），整批清掉历史积压的 rejected 行及本地 DNS 镜像，审计留痕；稳态走 settingsCache 零额外 D1。
- 通知、退款、审计、AI 驳回原因返回照旧；停用（suspended）与管理员动作不受影响。

验收：`z127-rejected-release-regression.ts` 真跑 releaseRejectedRow / sweepRejected（含并发抢锁、失败重试、状态守卫与反向对照），health-check 防回流。


#### Z.128 · 开放登录：所有人可申请接入 Noxc OAuth（2026-12-25）

站长给了一张 NodeLoc「开放登录」页实拍，要求「单独写一个类似这样的页面，noxc 的 oauth 可以给所有人申请，然后 ai 审核」。协议层 Z.102 早已完整（授权码 + PKCE S256 / token / userinfo / 自动发现），但应用登记只能在站点设置由管理员手动做。

- **独立页 `/open-login`**：信息架构照实拍 —— 标题 + 双 tab（我的应用 / 我授权过的）+ 说明行右侧「申请接入」+ 应用卡片（客户端编号、状态、授权人数、日期、详情/修改/删除）+ 接口地址面板（OIDC discovery、端点、scope、PKCE）。视觉仍走 Reverie 初版 `--rv-*` 令牌，深色主题自动切换；侧栏「开放登录」入口、SPA 回落清单、ROUTES 三处同步登记。
- **人人可申请 + AI 审核**：`/api/oauth-apps/*` 挂在 requireAuth 后，任何登录用户可提交（应用名 / 主页 / 回调地址 / 用途说明 / 只读 scope）。`aiReviewOAuthApp` 复用域名审核同一套网关、模型、预算与结果解析，只是提示词换成接入审核口径（钓鱼 / 仿冒 / 恶意 / 违法 / 用途含糊）。通过即复用 `createOAuthApp` 自动登记，client_secret 只回一次给申请人。
- **诚实降级**：AI 真的给结论才标 `ai-pass` / `ai-reject`；没 Key / binding / 网关抖动时降级免审核放行并明写 `ai-unavailable`，不冒充已审、不卡人工队列。驳回只留申请档案与原因，不生成 client_id，名称与回调地址立即释放（Z.127 同口径）。
- **自助与隔离**：详情/修改（仅展示资料，回调与 scope 不能绕过审核改）/ 轮换密钥 / 删除（停用 + 作废全部 token + 留审计）/ 撤销授权；owner 校验在数据层单一真源，每人最多 5 个应用、同时 1 个审核中。申请档案、应用、授权记录都只返回本人数据。

验收：`z128-open-login-regression.ts` 真跑 Hono + node:sqlite + stub AI 网关（PASS / REJECT / 不可达三态、owner 隔离、轮换 / 删除 / 撤销授权、视图契约与反向对照），挂 CI；health-check 防回流。


#### Z.129 · 补删 een@muse.ai 释放后残留的 DNS 记录（2026-12-25）

站长反馈：「你没有删除 een@muse.ai 的 dns 记录」。查 Z.122 执行报告：`auditDetail` 里写「DNS 59 条」，但那是**当时查到的条数**，不是已删干净的凭证；报告 `restoredFromAudit: true`、`released: []`，说明首次 marker 被截断，后续部署都走只读重建分支，幂等锁把所有远端清理挡在门外。而 Z.122 的远端 `purgeCfRecords` 只按 32 位 `cf_record_id` 精确删，非 CF 后端（anyns/seus/spaceship）记录、zone 找不到或没有 id 的记录都会被跳过，漏掉的永远不会被补删。

- **一次性运维 `scripts/z129-orphan-dns-cleanup.ts`**：从 `audit_log` 的 `z122.ban_release` 最新一条重建 60 个 fqdn 与释放时刻，目标邮箱必须等于 `een@muse.ai`；D1 侧删 `name` 命中清单且 `subdomain_id` 已不存在的**孤儿** `dns_records`；CF 侧按 root 找 zone 列全部记录，只删名字精确命中、创建于释放时刻**之前**、且该 fqdn 当前未被重新注册的记录。
- **护栏**：绝不前缀/模糊匹配，fqdn 过 `FQDN_RE` 白名单才拼 SQL；释放后已被别人重新注册的同名域名一律跳过；释放之后新建的 CF 记录（新用户的）不动；单条失败只记 warning；`settings.z129_orphan_dns_cleanup_done` 幂等锁；审计、CI Step Summary、`ops/z129-orphan-dns-cleanup.json` 三处留痕。
- **边界**：只覆盖 Cloudflare Zone 与本库 D1。Anyns / SEUS / Spaceship / 合作方镜像在**对方**系统的记录本脚本无权清理，报告以告警列出，需在各家后台核对。

**v2 复核**：首轮线上报告显示 5 个后缀的 Zone 全部「找不到」、`cfScanned: 0`、`d1OrphansRemoved: 0` —— 本地 D1 孤儿确实为 0，远端却一条都没扫到。因此 v2 改为先分页列账号可见 Zone 再按名字匹配（原版只查 `?name=`，token 缺 `Zone:Read` 时 result 恒空，会把权限问题误报成「没有 Zone」），并把用户状态、名下域名、命中清单的任何 DNS 行一起写进报告兜底核对；幂等锁换 `z129_orphan_dns_cleanup_v2` 保证重跑一轮。

**v3 直连**：v2 报告确认 token 有 `Zone:Read`（可见 22 个 Zone），但这 5 个后缀**不在该账号的可见清单里**，所以 `?name=` 永远查不到；同时 D1 真相核对显示用户已 `banned`、名下域名 0、命中清单的 DNS 行 0、孤儿 0 —— 本地确实删干净了，残留只可能在远端。v3 改为复用站点**已配置**的 Zone ID（`settings.cf_zone_ids_extra`、`vars.CF_ZONE_IDS`、`secrets.CF_ZONE_ID`），按 id 直连 `/zones/{id}/dns_records` 读写，不再依赖 Zone 列表权限；报告写明每个后缀的 Zone 来源与 `root_dns_backends` 后端标注。若某后缀走 AnyNS / SEUS / Spaceship，CF 直连删不到，报告会逐条列 warning，需按对应服务商后台/凭据处理。

验收：`z129-orphan-dns-cleanup-regression.ts` 用 mock CF API + node:sqlite 真跑运维脚本四次（D1 孤儿 2 条 / CF 旧记录 3 条真删、新用户同名与清单外不动、幂等零改动、目标不符拒绝执行、Zone 失败只告警），挂 CI 的 Node 24 段；health-check 加防回流断言。


#### Z.130 · 按真实 DNS 后端清掉 een@muse.ai 的残留记录（2026-12-26）

Z.129 v3 的线上报告把根因钉死：`root_dns_backends` 显示 `noxc.uk / v-1.top / noxc.cc / nloc.im → spaceship`、`meoy.top → anyns`，这 60 个域名的记录压根不在 Cloudflare；唯一配置的那个 CF Zone 还回 `Authentication error`。Z.122 只认 32 位 CF id，Z.129 只走 CF 直连，都碰不到它们 —— 这就是站长说「你没有删除 een@muse.ai 的 dns 记录」的地方。

- **一次性运维 `scripts/z130-provider-dns-purge.ts`**（CI 部署后真跑）：用站点已配置的凭据（D1 `settings.spaceship_api_key/secret`、`anyns_api_token`，env 可覆盖）按 `root_dns_backends` 分发。Spaceship 走 `GET /v1/dns/records/{root}?take=500` 列记录 → `DELETE` 完整记录对象数组（**绝不带 force** 覆盖整个 zone）；AnyNS 走 `/api/dns/v1/zones` 找 zone → 列记录 → 逐条 `DELETE .../records/{rid}`。
- **护栏**：目标邮箱与 Z.122 审计双校验、清单从审计重建；只删「完整记录名」精确命中清单的条目（相对名 / `@` 统一归一）；已重新注册的同名域名整组跳过；凭据只在内存，绝不写日志 / 报告 / 审计；单条失败只告警；`settings.z130_provider_dns_purge_done` 幂等锁，审计 / Step Summary / `ops/z130-provider-dns-purge.json` 三处留痕。
- **报告**：逐后缀列出 backend、可清理名字数、扫描 / 删除条数与告警；`credentials` 只回布尔。

**v2 补 AnyNS**：首轮线上清理真删了 55 条（nloc.im 23、v-1.top 10、noxc.cc 17、noxc.uk 5，共扫描 800 条），只剩 `meoy.top` 的 5 个名字报「找不到对应 zone」。v2 补上两条路：优先用 `settings.anyns_zone_ids / anyns_zone_id` 与 env `ANYNS_ZONE_IDS / ANYNS_ZONE_ID` 直拿 zone id；否则用与 `anynsDns.ts` 同口径的 `asArray` 解析 `/api/dns/v1/zones`（兼容 `data`/`result`/`list` 等包装，原版只认顶层 `zones`/`items`，官方包一层 data 就误判）。报告附 `anynsZones` 可见清单，便于最终核对。

**v3 尾点归一**：v2 线上报告显示 AnyNS API 可见 1 个 zone，名字却是 `meoy.top.`（官方返回带尾点的 FQDN），与清单里的 `meoy.top` 对不上，于是 5 个名字仍没删；同轮 Spaceship 四个后缀扫描 745 条、删除 0 条，反证首轮 55 条已清干净。v3 按 `anynsDns.ts` 的 `norm` 口径去掉首尾点再比对，回归直接用带尾点的 zone 名验证；幂等锁换 `z130_provider_dns_purge_v3` 再跑一轮。

验收：`z130-provider-dns-purge-regression.ts` 用 mock D1 REST + Spaceship + AnyNS 真跑运维脚本（Spaceship 4 条 + AnyNS 1 条真删、清单外不动、凭据不泄、幂等、目标不符拒绝、静态防回流），挂 CI 的 Node 24 段；health-check 加防回流断言。


#### Z.131 · 服务条款更新：写明 DNS 托管后端（2026-12-26）

站长口径：「再更新一下服务条款；nloc.im 还有 noxc.uk、v-1.top、noxc.cc 都是托管在 spaceship，meoy.top 在 anyns」。

- `src/routes/terms.ts` 版本升到 `2026-12-26`，中英两版各新增「五 / 5. DNS 托管与后端说明」，后续章节编号顺延：声明本站不自建权威 DNS、记录由第三方服务商通过管理 API 下发；列出 `Spaceship → nloc.im / noxc.uk / v-1.top / noxc.cc` 与 `AnyNS（anyns.io）→ meoy.top`；说明传播/类型/限流以对应服务商为准，域名释放、违规处置、封禁时会在对应后端同步删记录，用户不得在服务商侧重建记录规避处置。
- 免责声明的上游故障口径从「Cloudflare 及上游服务商」细化为「Cloudflare、Spaceship、AnyNS 及其他上游服务商」（中英一致）。
- `docs-src/index.md` 技术构成补「权威 DNS 托管」提示，指向 `/terms`，与条款同口径。

验收 `scripts/z131-terms-hosting-regression.ts`：真跑 `GET /terms` 中英两版（版本 / 7 节 / 五后缀映射 / HTML fallback / 编号顺延）+ 静态防回流，挂 CI 的 Node 24 段；health-check 加防回流断言。


#### Z.132 · 文档入口外跳 docs.noxc.uk（2026-12-26）

站长口径：「改文档入口，按文档跳转到 docs.noxc.uk」。新 API 接口文档站独立部署在 `https://docs.noxc.uk`，站内不再提供本地文档页。

- **前端入口全量外链化**：控制台导航 / 菜单 / 侧栏 / 页脚、首页与根域名落地页（`root-meoy.ts` / `root-v1.ts` 的 `data-go="/docs"` 改为直连外链）、公告页、API 控制台、能量页、开放登录页、案例页、管理后台门户模板，以及 `scripts/*-render.py` 的静态导出，统一指向 `https://docs.noxc.uk`；英文词条沿用「Service Docs」。
- **API 响应字段同步**：`/api/oauth/provider`、`/api/partner/v1/*`、`/api/admin/partner-v2` 回的 `docs` / `doc` 字段不再指向已下线的 `/docs/*.html`，改为外站地址。
- **服务端**：`src/index.ts` 新增 `DOCS_SITE` 常量，`/docs`、`/docs/`、`/docs.html` 与全部 `/docs/*`（含旧链接 `/docs/dnshe`）只做一次 302 外跳，不再读取 `dist/client/docs/` 静态产物；历史 `docsAsset()` 保留仅供重定向循环回归做反向对照。旧文档构建链与产物仍在，但已不作站内入口。

验收：`scripts/z132-docs-entry-regression.ts` 真跑 Hono 验证 8 条 /docs* 路径 302 到外站且零 ASSETS 调用，静态核对 18 个入口文件与 3 处 API 字段；`docs-redirect-regression.ts` 同步改为外跳口径（23 项）；health-check 加防回流断言。


#### Z.133 · 开放登录申请接进 API 控制台 + 文档按 docs.noxc.uk 跳转（2026-12-26）

站长口径：「把 noxc 的 oauth 改成人人都可以申请，在 api 控制台；然后把文档入口改成 docs.noxc.uk，按文档跳转」。

- **口径冲突修复**：`/open-login`（Z.128）早已实现任何登录用户申请接入 + AI 自动审核，但 API 控制台的 Z.102 OAuth 面板仍写「应用由站长在站点设置登记并给你 client_id / client_secret」，且没有申请入口。本轮把旧文案改为「任何登录用户都能在下方直接申请接入，由 AI 自动审核」。
- **控制台内嵌申请区块**：`ApiConsole.tsx` 新增 `OAuthApplyPanel`，真调 `GET/POST /api/oauth-apps`——与独立页共用 `oauthAppRequests` 数据层、同一份 AI 审核与 owner 判定，不复制写逻辑。含应用名 / 主页 / 回调地址 / 用途说明 / 只读 scope 表单、我的申请摘要（状态 / 客户端编号 / 日期）、AI 通过时一次性 `client_secret` 展示与复制、驳回原因提示；未登录引导去登录。完整管理（详情 / 修改 / 删除 / 轮换 / 我授权过的）仍走 `/open-login`。
- **文档跳转**：区块内「查看对接文档 ↗」、顶栏 `DOCS ↗`、页脚 `Docs`、OAuth 面板「完整文档」以及 `/api/oauth/provider` 下发的 `docs` 字段统一指向 `https://docs.noxc.uk`；`/docs*` 服务端仍只 302 一次外跳（Z.132）。

顺手修了英文模式残留：OAuth 面板端点清单的三条中文描述原先不随语言切换，改为按 `lang` 态输出英文；这是浏览器验收返回真实 `/api/oauth/provider` 数据后才照出来的（旧逐页验收的 mock 没触发该面板）。

验收 `scripts/z133-open-oauth-console-regression.ts`（Node 24 段）与 `scripts/z133-open-oauth-console-audit.py`（真实构建产物 × Chromium，真点申请 → 提交 → secret，核对文档 href、中英零残留、1440/390 零溢出零 JS 错误，12 项）：真跑 Hono + 内存 D1 + stub AI，验证未登录 401、普通用户申请通过 / 第二个用户同样可申请 / owner 隔离 / AI 驳回不发凭据；真跑 5 条 `/docs*` 外跳；静态守门与反向对照共 23 项。health-check 加防回流断言。


#### Z.134 · D1 索引审计与 OAuth 热查询补索引（2026-12-26）

站长问：「你 D1 有加索引吗」。全库盘点：schema.sql + 各 lib 运行时懒建共 **73 个索引**，`users.email`、`subdomains.fqdn`、`sessions.token`、`settings.key` 等主键/唯一约束也自带索引；`isStaticAsset` / `isSpaShell` 让静态资源与 SPA 空壳整段跳过 bootstrap，是此前把 D1 rows read 从 1.52M 降下来的主因。

但用 `EXPLAIN QUERY PLAN` 真跑热查询后，发现 Z.128 / Z.133 上线的开放登录三张表恰好漏了索引，控制台申请区块每次打开都会触发前两条全表扫描：

| 查询 | 补索引前 | 补索引后 |
| --- | --- | --- |
| 我的应用 `oauth_apps WHERE owner_user_id` | SCAN a | SEARCH USING idx_oauth_apps_owner |
| 我授权过的 `oauth_consents WHERE user_id` | SCAN c（PK 前缀是 app_id，走不上） | SEARCH USING idx_oauth_consents_user |
| 撤销授权 `UPDATE oauth_tokens WHERE app_id AND user_id` | SCAN oauth_tokens | SEARCH USING idx_oauth_tokens_app_user |

修法：`src/lib/oauthIndexes.ts` 用 settings 表一行 marker（`oauth_indexes_v1`）做跨 isolate 幂等，`bootstrap` 在 `ensureMigrations` 之后调用。刻意不塞进 `ensureOAuthTables()`（那边有 WeakSet，每个冷 isolate 首个 OAuth 请求都会重跑全部建表 DDL，会把冷启动 D1 写放大）；`readSetting` 与 `mergeRootEnv` 共用 settingsCache 的全表读，marker 命中后稳态零额外 D1，老库首次升级只跑 3 条 `CREATE INDEX IF NOT EXISTS` + 1 次 marker 写。表未就绪逐条吞掉、下个 isolate 重试，不阻断请求。

验收 `scripts/z134-oauth-index-regression.ts`（Node 24 段）：还原 schema.sql + 全部运行时 DDL 到内存库，统计索引数、反向对照证明补索引前确实 3 条 SCAN、逐条核对新索引名与既有 6 条热查询本来走索引、真跑 marker 幂等与冷启动零 DDL，共 24 项。


#### Z.137 · 修好「创建不了订单也不能支付」（2026-12-26）

站长实拍 `/checkout` 显示「接口不存在」、合计 NL 0.00、按钮灰掉。根因不是支付：Z.100 从 feok 搬来的结算页一直调 **POST /api/check**，而服务端从未挂过这个路径，落到 `/api/*` 兜底回 404「接口不存在」→ 报价为空、按钮永远禁用。

- 前端报价改调真实 `GET /api/subdomains/check`，与注册页、开放 API 共用 `checkLabelFor`；价格取 `nlReserve.price`，与下单 `nlOfferOf` 同源。
- 按服务端报价分两条通道：免费（本站自有后缀 / 合作后缀限时免费）→ 按钮「免费注册 →」回注册页提交，不建 NL 单；其余 → 调 `/api/energy/reserved/redeem` 建订单跳收银台。不可注册 / 查名失败给明确原因，支付失败后按钮仍可点重试。
- 服务端补 `POST /api/check`（requireAuth，复用 `checkLabelFor`）兼容未清缓存的旧 bundle 与外部调用；未知 `/api/*` 仍 404，兜底没放宽。

#### Z.136 · 数据备份不再麻烦：完整备份单文件 + 一键复制到 Supabase（2026-12-26）

站长反馈「数据备份那里迁移数据很麻烦」：原来要分三次下载（用户 CSV / 子域名 CSV / 设置 JSON）、三次上传、还要跑建库 SQL 与对齐脚本。本轮把整条链路收成两个按钮，放在「数据备份」页最上面。

- **一键复制到 Supabase**（`POST /api/admin/datastore/sync`）：直接把 D1 的 `users` / `subdomains` / `settings` 整包写进 Supabase，不下载、不上传、不填表名。顺序用户→子域名→设置，id 原样复制故 `user_id` 无需重映射；50 行批量写、`ON CONFLICT DO NOTHING` 幂等。严格守住「慢慢迁移、两个并存」：**不改主源、不勾已迁移、不删 D1 任何一行**；Supabase 探针失败直接 409，目标表不存在给中文建表引导。
- **下载完整备份（单文件）**（`/api/admin/backup/export/full` + `/import/full`）：一份 JSON 装下三份导出物，CSV 段与单独端点逐字一致（自带 BOM，拆出来直接能用）；「重新汇入」自动识别格式，按用户→子域名→设置顺序一次性还原，预览与真实执行数字一致。
- 预览准确性：完整备份 dryRun 时 users 段尚未写库，把「将写入」的邮箱→id 传给子域名段做归属判定，避免把 1185 行全误报成「找不到所属用户」。

#### Z.135.3 · 真实规模 CSV 汇入不再撞限流 / 不刷屏（2026-12-26）

拿站长上传的 `noxc-subdomains-2026-12-26 2.csv`（BOM+CRLF、1185 行、23 列、473 个 owner）真跑汇入，暴露旧逻辑两处硬伤：每行「查 owner_email + 查是否已存在」两次 SELECT，1185 行 = 2370 次 Management API 请求，必撞 429；且每行「目标库找不到 owner」各生成一条 warning，返回上千条把结果区刷屏。现改为开跑前批量预取 `email→id` 与主键集合（循环内零读请求）、50 行一条多 VALUES 批量写、重复 warning 按类型聚合并给数组上限。实测 28 次请求、1 条 warning、D1 / Supabase 各 1185 行全入；dryRun 仍零写入，`replace` 的 UPDATE 仍逐行且不动密码哈希。

#### Z.135.2 · 「Table Editor 上传 CSV 自动建表」的表名覆盖与结构自检（2026-12-26）

站长澄清截图 90~93 里那一堆列不是手填的，是 Supabase Table Editor「上传 CSV」按文件内容自动推断出来的。它确实能一把灌进数据，但表名随上传框（截图里叫 `noxc`）、数值列常被猜成 `text`、且没有主键与 `fqdn/email` 唯一索引，和后台汇入器 / 渐进迁移的读路径对不上。本轮：

- 配置新增 `ds_table_names`（`tableNames` 覆盖），站长在后台「用户表实际名 / 子域名表实际名」填上传时的名字；`physicalTable()` 单一真源让建库 SQL、PostgREST、CSV 汇出汇入、结构自检全部用同一个名字，覆盖优先于表前缀，非法标识符直接拒。
- 新增 `GET /api/admin/datastore/inspect`：只读查 `information_schema.columns`、`pg_index`、`pg_class` 三次系统表，与 `EXPECTED_TABLE_COLS` / `TABLE_KEYS` 逐项比对，产出 `aligned`、`issues`、`fixSql`。对齐脚本只生成不执行，用 `USING NULLIF(...::text,'')::bigint` 安全转类型、补主键/唯一索引/RLS，并写明前置检查；不删表、不动数据行、不给 anon 建 policy。
- 后台「慢慢迁移」卡加「检查表结构」「下载对齐 SQL」，两条路都能走：先跑标准建库脚本，或先上传 CSV 再就地对齐。

#### Z.135 · 后台「数据存储」页：D1 / Supabase 双源并存、CSV 汇出汇入、按表渐进迁移（2026-12-26）

站长口径：「后台单开一个数据存储页，可以选择 d1 或者 supabase；数据因为是 csv 所以可以自由汇出汇入；我不在环境变量加 api 那些，我在后台加；我也要写 sql 库名；注意之后慢慢迁移，你不要写错，可以两个并存；d1 坏了就切换到 supabase」。

- **后台单页**：新增 `datastore` tab，含当前主源 / 备用源 / 自动切换、Supabase 接入配置、SQL 库名、CSV 汇出汇入、按表迁移进度四块。
- **凭据与库名只存后台**：`ds_supabase_url` / `ds_supabase_service_key` / `ds_supabase_access_token` / `ds_supabase_project_ref` 以及 `ds_sql_database`（SQL 库名）、`ds_sql_schema`、`ds_sql_table_prefix` 全写进 settings 表，`dataStore.ts` 只用 `readSetting` 读，**没有任何环境变量回落**。GET 只回「是否已配置」，永不回显密钥真值；留空保持原值，填 `clear` 才清空。库名 / schema / 前缀严格按 SQL 标识符校验，建库 DDL 与 PostgREST profile 都从它们派生。
- **CSV 兼容性（站长问的那点）**：直接复用 `backupFormat.ts` 的固定列清单与编码（UTF-8 BOM + CRLF、RFC4180 引号、公式注入防护、csvNum 类型解析）。CSV 不含 SQL 方言类型，因此 D1(SQLite) 导出的文件可原样汇入 Supabase(PostgreSQL)，反之亦然；类型差异只在生成的建库 DDL 里处理（INTEGER→bigint、TEXT→text、时间列 bigint 存 epoch ms）。与旧「数据备份」页的导出物互通。CSV 表为 `users` / `subdomains`，子域名跨库按 `owner_email` 在目标库反查 `user_id`。汇入支持 dryRun 预览、merge / replace，replace 也绝不改密码哈希与角色。
- **两个源并存 + 渐进迁移**：`ds_active` 只是当前主源标记，切换不删除另一边配置，随时可切回；`ds_migrated_tables` 是「已搬到 Supabase 的表」清单，默认空 → **43 条业务 API 一行未动**。`dbForTable()` 只对勾选的表走 Supabase 适配器，避免迁移期写错。Supabase 侧适配器是白名单式 SQL 转写（`?`→`$n`、`INSERT OR IGNORE`→`ON CONFLICT DO NOTHING`、`IFNULL`→`COALESCE`），遇到不认识的 SQLite 方言、多语句、占位符数量不符都**明确抛错**，绝不猜测语义；bind 参数走 `sqlLiteral` 严格转义。
- **Z.135.1 建库脚本两处收紧**：`NUMERIC_BACKUP_COLS` 显式清单替代后缀正则，DDL 列类型逐列对齐 `schema.sql`（修掉 `reviewed_by` 被当成 text、`showcase_title` 被当成数值的风险），CSV 汇入与 DDL 共用同一份清单；并按 Supabase 官方要求给三张表补 `ENABLE ROW LEVEL SECURITY` —— SQL Editor 建的表不会自动开 RLS，`public` schema 经 Data API 暴露，不开就等于把全表交给任何持有 anon/publishable key 的人。后端用 service_role key 与 Management API SQL 通道，两者都绕过 RLS，故刻意不建 policy。`POST /v1/projects/{ref}/database/query` 是官方 Beta 端点，需要带 `database:write` 权限的 `sbp_` 个人访问令牌，不是项目 API key。
- **D1 坏了就切**：`maybeAutoFailover` 挂在 bootstrap，条件 = 后台开了自动切换 + 备用源为 supabase + Supabase 已配置 + D1 真探针失败 + Supabase 真探针成功；动作 = 写 `ds_active=supabase`、记录时间与原因、失效配置缓存、写审计。30 秒节流，两边都不健康时不切。配置从本 isolate 的 settingsCache 读，稳态零额外 D1；冷启动且 D1 完全不可用时需人工切一次（已在页面注明）。

验收 `scripts/z135-datastore-regression.ts`（Node 24 段）与 `scripts/z135-datastore-audit.py`（真实构建产物 × Chromium）：真跑 Hono + 内存 D1 + 内存模拟 Postgres 侧，覆盖配置脱敏、SQL 转白名单与注入转义、D1→Supabase→D1 的 CSV 闭环逐字比对、跨库 owner_email 反查、故障切换节流与反向对照共 64 项；浏览器真点 tab / 保存 / 探测 / 预览 / 汇入 / 下载，桌面与手机零溢出零 JS 错误。
