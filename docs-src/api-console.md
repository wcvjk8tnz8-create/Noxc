# API 控制台 · 在你的站点注册 Noxc 域名

站长可以**逐用户**开通 API 控制台。开通后，该用户在 `/api-console` 生成一枚
API key，把它放到自己站点的**服务端**，访客不用跳来本站，就能在对方的站点
注册这里的二级域名。

## 自动生成，不用申请

**所有登录用户都自动拥有 API 密钥**，不需要站长开通或点任何按钮。第一次打开
`/api-console` 就自动发一把「默认密钥」，立刻能调开放 API；之后再进不会重复
生成。已撤销过全部密钥也不会被强行塞回一把，你随时可以自己点「新建密钥」
（每个账号最多 10 把有效）。

## 生成与复制

1. 打开 `/api-console` → 自动拿到默认密钥；想再要一把就填站点备注与「允许来源」
   （选填），点「新建密钥」
2. **明文会保存下来**：列表每行都有「复制」按钮，关掉页面、刷新、隔天回来
   都能再取回同一串 key，不再「只显示一次」
3. 可随时停用 / 启用 / 撤销；撤销后立即失效，建议立刻新建一把替换

「允许来源」是浏览器来源约束：配了之后，带 `Origin` 头的请求必须命中白名单；
服务端到服务端的调用通常不带 `Origin`，始终放行。

> **代价**：为了能随时复制，明文会存进数据库，数据库泄露即等于密钥泄露。
> 所以 key 只能放服务端，一旦怀疑外泄请立刻撤销重建；Bearer 校验本身仍只认
> SHA-256 哈希。

## 接口一览

所有请求都带 `Authorization: Bearer <API_KEY>`（也支持 `X-Noxc-Api-Key` 头）。

| 方法 | 路径 | 用途 |
|---|---|---|
| GET | `/api/open/v1/me` | 校验 key，返回账号配额与已用数 |
| GET | `/api/open/v1/roots` | 可用的根域名后缀 |
| GET | `/api/open/v1/check?label=&root=` | 查询可用性、价格、NL 报价 |
| GET | `/api/open/v1/domains` | 列出该账号名下域名 |
| POST | `/api/open/v1/domains` | 注册本站子域名 |

`POST /domains` 的请求体：

```json
{ "label": "mysite", "root": "noxc.uk", "note": "from my site" }
```

`root` 必须是 `/roots` 列出的后缀之一。返回的 `fqdn` / `status` / `pay` /
`pool` 与网页注册完全一致。

## 接驳示例

> **key 只能放服务端。** 绝不能写进浏览器 JS、HTML 或公开仓库 —— 拿到 key
> 的人就能以你的账号注册域名。

```bash
curl -sS "https://nic.299282.xyz/api/open/v1/check?label=mysite&root=noxc.uk" \
  -H "Authorization: Bearer <YOUR_API_KEY>"

curl -sS -X POST "https://nic.299282.xyz/api/open/v1/domains" \
  -H "Authorization: Bearer <YOUR_API_KEY>" \
  -H "Content-Type: application/json" \
  -d '{"label":"mysite","root":"noxc.uk","note":"from my site"}'
```

```php
<?php
$key  = getenv('NOXC_API_KEY');
$base = 'https://nic.299282.xyz/api/open/v1';
$ch = curl_init($base . '/domains');
curl_setopt_array($ch, [
  CURLOPT_POST => true,
  CURLOPT_POSTFIELDS => json_encode(['label' => 'mysite', 'root' => 'noxc.uk']),
  CURLOPT_RETURNTRANSFER => true,
  CURLOPT_HTTPHEADER => ['Authorization: Bearer ' . $key, 'Content-Type: application/json'],
]);
$res = json_decode(curl_exec($ch), true);
curl_close($ch);
echo $res['fqdn'] ?? $res['message'];
```

## 合作方接入（nic.fj.kg / zerexa）

站长正与 zerexa 合作，让 `fj.kg`、`awa.bz` 两个根域名可以在 Noxc 注册。
**接口联调完成前这两个后缀完全不显示**：注册页、首页、`/check`、开放 API
`/roots` 都看不到，直接指定也会回「尚未开放注册」。

后台「站点设置 → 合作方深度接入」按顺序操作：填对方地址与令牌 → 点
「联调测试」（只查后缀与查名，不真注册）→ 点「显示可注册」。改了地址 /
令牌 / 端点会自动清空联调结论并收回显示。

**已按对方 `NOXC_API.md` 真实契约对齐**：`Authorization: Bearer` 调用
`/api/noxc/*` 13 个端点，注册体为
`email / subdomain / domain / nameservers / whoisPrivacy`，默认 NS 为
`ns1.dns.zerexa.net` + `ns2.dns.zerexa.net`（即由对方托管 DNS）。
邮箱没在对方注册过会自动创建**待激活影子账号**并消耗对方额度
（新账号 PSL 额度为 0，`fj.kg` / `awa.bz` 属 PSL 类，可能返回
`PSL_QUOTA_EXCEEDED`）；额度与错误码会原样透传，不包装成「注册失败」。
令牌只存在本站服务端，后台只回掩码。

显示后注册这些后缀时，本站会先通过对方 API 真正创建域名，再在本地写一条
**镜像域名**挂到你账号名下（配额、积分、审计与网页一致），DNS 记录请在
对方托管 —— 本站「DNS 记录」页的增删改会由 Worker 带 Bearer 直接调用对方 `/api/noxc/dns/records`（create / update / delete），无需跳对方控制台；打开记录页时还会拉一次对方权威列表同步本地镜像。「域名托管 / NS 委派」
则走 `POST /api/noxc/update { email, fqdn, nameservers }` 改注册项委派，
撤销时改回默认 NS，不再往本站 Cloudflare Zone 写 NS 记录。对方接口失败时
不会落库、不会扣分。

另有一组单独开给合作方服务器的 `/api/partner/v1/*` 接口，使用专用服务账号
的 Bearer key，普通用户的 key 不能调用。除查后缀 / 查名 / 注册 / 列域名外，
现在也提供 **DNS 记录读取与增删改**（`GET/POST /api/partner/v1/dns/records`）
以及 **改 NS 委派**（`GET/POST /api/partner/v1/nameservers`）：
复用网页控制台同一套记录校验与写入后端，作用域只限「专用服务账号名下、
由这组接口注册」的 Noxc 自有域名；`fj.kg` / `awa.bz` 这类镜像域名仍归对方
控制台管理，本站接口会拦下。详细契约见给合作方的接入文档。

## 合作后缀的 WHOIS 查询

公开 WHOIS 页（`/whois?name=xxx.fj.kg`）现在也能查 `fj.kg` / `awa.bz`：
注册详情来自 **Zerexa NOXC 接口**的
`GET /api/noxc/domain`，不是 RDAP，也不是本站镜像表。会显示 NS 服务器、
域名状态、注册时间、WHOIS 隐私开关与管理方控制台入口。

- 该端点要求提供域名所有者邮箱，本站用注册时存下的发起邮箱**代查**；
  返回的明文邮箱会按站点设置的 `whois_holder` 脱敏，公开查询看不到全址
- 不是通过本站注册的 Zerexa 域名，本站没有所有者信息，不会猜测或编造
  结果，页面会引导去 Zerexa 控制台查询
- 对方接口暂不可用时，页面会明确标注「本站镜像 / 非权威」，不会拿旧数据
  冒充实时结果
- 站长关闭「显示可注册」期间，该查询不会向对方发出任何请求

**契约真源**：后台「合作方深度接入 → 同步 OpenAPI」会由 Worker 直接读取对方的
`/openapi.json`，自动识别公开只读 WHOIS 端点并填入配置（路径与参数名都从规范
里解析，不写死）。同步后**任意** `fj.kg` / `awa.bz` 域名都能查；未同步或公开
端点不可用时，才回退到 `/api/noxc/domain` 代查（仅限本站注册过的域名）。
对方文档写明「WHOIS 默认文本」，所以同步时会自动带上 `format=json` 请求
结构化数据；纯文本响应则原样展示、不猜测注册状态。**404 = 该域名未登记**
（JSON 为 `found:false`、文本为 `No match`），页面会显示「未注册 / 可注册」，
不会当成接口故障。

**价格与结算**：合作方域名一律走 NodeLoc 能量收银台（**必须 NL 支付**，
积分 / 免费 / 优惠码都不能绕过）。**所有合作后缀统一价**（`fj.kg`、`awa.bz`
及 `3fmc`、`mikufans` 等 web3 / handshake 单标签后缀同价）：

- **限时 50 NL / 个**，到 **2026-12-31（北京时间，含当天）** 为止
- **2027-01-01 00:00（UTC+8）起自动变 150 NL / 个**

服务端按请求时刻判定，不依赖后台手动改价、不需要定时任务；`/check`、下单、
查单确认与 `/api/config` 共用同一个 `partnerScheduledPrice()`。
下单时把当时的价锁进订单，跨零点付款仍按锁定的 50 NL 发货。付款确认后
本站会调用对方 `/api/noxc/register` 真正注册，不是只在本地留一条记录。
注册页展开时每个合作后缀会标出类型、当前 NL 价格与「限时」标记。
后台价格框现在只保留 `0 = 关闭该后缀` 一个语义，其余值会被统一价覆盖。

**开放哪些后缀**：后台「站点设置」隔壁的「合作方接入」独立页里，点
「从 Zerexa 加载后缀」会调用对方公开的 `GET /api/domains`，拉取实际可注册后缀、
默认后缀、定价模式与第三方后缀。勾选后点「应用所选后缀」保存 —— **未勾选的后缀
不会出现在注册页**。注册页展开时合作方后缀按每行五个分组展示，本站自有后缀
单独放在「其他域名」一行。

**查名**：同步还会识别公开端点 `GET /api/check-subdomain?subdomain=&domain=`
（`x-audience: public`，无需登录）。注册页输入名字时就会先问 Zerexa
是否已被占用，不用等提交后才收到 `409 DOMAIN_TAKEN`。额度预检仍需登录
（要带账号邮箱），两者分开。

## 配额与无限配额申请

透过你的 API key 注册的域名**都算在你这个账号名下**：写进本站 `subdomains`
表、占你的配额、扣你的积分、走你的审核，本站「我的域名」里全看得到，
第三方站点不存副本。

配额快满时，可以在 `/api-console` 顶部配额横条点「申请无限配额」，填一句
用途说明提交。站长会在管理后台「配额申请」标签页看到（含你的当前配额、
已用域名数与理由），批准或驳回并可能附一句备注：

- **批准**：配额改为 `-1`（不限量），此后网页注册与 API 注册都不再受数量
  上限约束；但**积分照扣**，积分不足仍会失败
- **驳回**：配额不变，你可以改理由再次申请

同一时间只能有一条待审申请；已是无限配额的账号不用申请。

## 规则与网页注册完全一样

`POST /domains` 直接复用网页注册那一段代码，不是另开的旁路：

- 可用性、系统保留名、**NL 专售（20 NL ≈ 60 积分）**、按后缀单独定价
- 全局 / 按后缀暂停申请、单域名待审队列、配额、每人每后缀注册次数
- 普通积分与单字积分两套池、DC 优惠码、有效期、AI 自动审核
- 审计日志会写明 `API key nk_xxx 代注册`，可追溯是哪枚 key 注册的

唯一的区别是**不需要滑块验证**（第三方站点服务器过不了滑块，滑块本来也不是
API 的鉴权手段）。网页注册仍然要求滑块，没有被带松。

## 失效条件

key 无效、已撤销、已停用、账号被封禁、授权被关闭、来源不在白名单，都会返回
`401`。域名始终归属 key 绑定的账号，占用他的配额、扣他的积分；别人的 key
看不到你的域名。

`OPTIONS` 预检返回 `204`，并按白名单回显 `Access-Control-Allow-Origin`，
不设 `Allow-Credentials`。
