# 树洞旅馆 · Avalon Treehole Inn

卡通风格的旅馆入住登记系统：旅客注册 / 登录、职位选择、身份工牌、单人房卡、管理员后台与退房记录。

同一套前端同时支持两种模式：

- **服务器同步模式**：Node.js + SQLite 后端，支持多设备共享
- **本机模式**：直接打开 `offline.html`，数据保存在浏览器，无需服务器

![界面预览](preview.png)

## 功能

- 旅客注册：名称、密码、自选房号、职位
- 单人单间：房间唯一、楼层房号校验（101–399）
- 职位：旅客、前台、保洁、服务员、维修、行政、财务、安保、餐饮、管家、园丁、活动策划、副店长（不含店长）
- 登录后显示身份工牌、房卡和入住信息
- 管理员后台：
  - 入住总览
  - 账户管理
  - 退房记录
  - 搜索 / 职位筛选
  - 办理退房：释放房间、停用账户、保留历史
  - 修改任意住客密码
  - 修改管理员密码
- 服务器模式：密码 scrypt 哈希、HMAC 令牌、权限隔离、CSP、SQLite 持久化
- 本机模式：无需后端，适合演示与单机使用

## 技术栈

- 前端：原生 HTML / CSS / JavaScript，不依赖前端框架
- 后端：Node.js 24、内置 `http`、内置 `node:sqlite`
- 数据库：SQLite（服务器模式）；localStorage（本机模式）
- 部署：Docker / Railway / Render / Fly.io
- **无第三方 npm 依赖**

## 本地运行

要求 **Node.js 24+**。

```bash
node server.js
```

打开 <http://127.0.0.1:3000/>。

Windows 可双击：

```text
启动旅馆.bat
```

手机局域网访问：

```text
启动旅馆-局域网.bat
```

或：

```bash
HOST=0.0.0.0 PORT=3000 node server.js
```

### 本机离线模式

直接打开 `offline.html`。

### 管理员

- 账号：`admin`
- 初始密码：`admin123456`（本地演示默认值）
- **上线部署时请通过 `ADMIN_PASSWORD` 环境变量设置新密码，并登录后台修改**

## 部署到公网

推荐 **Railway**：<https://railway.com>

项目已准备：

- `Dockerfile`
- `railway.json`
- `render.yaml`
- `fly.toml`
- `docker-compose.yml`
- `DEPLOY.md`（完整步骤）

部署关键点：

1. 将本仓库部署到 Railway / Render / Fly.io
2. **必须挂载持久化磁盘到 `/app/data`**，否则 SQLite 数据会丢失
3. 设置 `HOST=0.0.0.0`
4. 设置 `ADMIN_PASSWORD=你的管理员密码`
5. 生成公网域名

完整说明见 [DEPLOY.md](DEPLOY.md)。

> 不建议用 Vercel / Netlify 免费版部署本后端，因为它们的文件系统是临时的，无法持久化 SQLite。

## 目录结构

```text
.
├─ server.js                 HTTP 服务与 API
├─ src/
│  ├─ auth.js                scrypt 密码哈希、HMAC 令牌
│  ├─ db.js                  SQLite 初始化、账户、退房记录
│  └─ roles.js               职位、房号、密码校验
├─ public/
│  ├─ index.html             在线前端
│  └─ app.js                 服务器/本机模式自动切换
├─ offline.html              单文件离线版
├─ tools/build-offline.js    重新生成 offline.html
├─ tests/api.test.js         后端端到端测试
├─ deploy/                   Caddy / Nginx 配置示例
├─ DEPLOY.md                 部署步骤
├─ Dockerfile
├─ docker-compose.yml
├─ railway.json
├─ render.yaml
├─ fly.toml
└─ package.json
```

## 测试

```bash
node --test tests/api.test.js
```

测试使用临时数据库与随机端口，覆盖注册、重复名称/房间、密码校验、旅客登录、管理员登录、退房、房间释放、密码修改与权限隔离。

## 数据

- 服务器：`data/hotel.sqlite`
- 本机：浏览器 localStorage 键 `treehole-hotel-v1`

备份服务器数据：停止服务后复制 `data/hotel.sqlite` 及同名 `-wal` / `-shm` 文件。

## 安全说明

- 服务器模式密码使用 scrypt 加盐哈希，数据库不保存明文
- 令牌 HMAC-SHA256 签名，默认 12 小时有效期
- 管理员与旅客接口权限分离
- 注册 / 登录有基础频率限制
- 默认只监听本机；公网部署请使用平台 HTTPS 或反向代理
- 上线后立即修改默认管理员密码
- 本机模式为纯前端演示，密码保存在浏览器，不适合真实生产账户系统

## License

未指定开源协议。如需公开使用，请补充 LICENSE 文件。
