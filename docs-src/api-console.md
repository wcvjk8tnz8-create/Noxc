# API 控制台 · 在你的站点注册 Noxc 域名

站长可以**逐用户**开通 API 控制台。开通后，该用户在 `/api-console` 生成一枚
API key，把它放到自己站点的**服务端**，访客不用跳来本站，就能在对方的站点
注册这里的二级域名。

## 谁可以开通

站点设置 → 用户 → 每行的「API」按钮，由管理员单独勾选。未开通的用户打开
`/api-console` 只会看到「尚未开通」。关闭授权会**立即停用该用户全部 key**，
不用逐个撤销；重新开通后用户需要自己再点一次「启用」。

## 生成 key

1. 打开 `/api-console` → 填站点备注（自己看的）和「允许来源」（选填）
2. 点「生成 key」→ **立刻复制明文**。服务端只存 SHA-256 哈希，列表永远只给
   前缀 `nk_xxxxxxxx…`，刷新后取不回明文；弄丢了就撤销重发
3. 每个账号最多 10 个有效 key，可随时停用 / 启用 / 撤销

「允许来源」是浏览器来源约束：配了之后，带 `Origin` 头的请求必须命中白名单；
服务端到服务端的调用通常不带 `Origin`，始终放行。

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
