# 树洞旅馆 · 部署上线说明

这个项目包含完整前端和后端，部署后由一个网址同时提供页面和 API。

**推荐部署网站：[Railway](https://railway.com)**  
备选：[Render](https://render.com)、[Fly.io](https://fly.io)、[Zeabur](https://zeabur.com)、云服务器（Docker）。

> 部署需要使用你自己的 GitHub / Railway / Render 账号。我无法用你的账号登录第三方平台，因此不能直接替你生成一个公网链接；按下面的步骤完成后，平台会给你一个 `https://xxx.up.railway.app` 之类的网址。

---

## 一、推荐方案：Railway（步骤最少）

Railway 支持 Docker、持久化 Volume 和自动 HTTPS，适合本项目的 SQLite 文件存储。

### 1. 准备文件

将 **`treehole-hotel-integrated` 目录里的全部内容** 上传到一个 GitHub 仓库。

推荐仓库结构（直接放在仓库根目录）：

```text
package.json
server.js
Dockerfile
railway.json
src/
public/
tools/
tests/
README.md
```

如果仓库根目录是父文件夹，则在 Railway 里把服务的 **Root Directory** 设为 `treehole-hotel-integrated`。

### 2. 部署

1. 打开 https://railway.com
2. 使用 GitHub 登录
3. 点击 **New Project**
4. 选择 **Deploy from GitHub repo**
5. 选择刚才的仓库
6. Railway 会自动识别 `Dockerfile` 并开始构建

### 3. 添加持久化磁盘（关键）

如果不加磁盘，SQLite 数据会在重新部署后丢失。

1. 进入刚创建的服务
2. 找到 **Volumes / 磁盘**
3. 新建 Volume
4. 挂载路径填写：

```text
/app/data
```

5. 重新部署一次服务

### 4. 设置环境变量

在服务 → **Variables** 中添加：

```text
HOST=0.0.0.0
ADMIN_PASSWORD=你自己设置的管理员初始密码
```

可选：

```text
TOKEN_SECRET=一段至少16位的随机字符串
```

说明：

- `PORT` 由 Railway 自动注入，不要手动覆盖
- `ADMIN_PASSWORD` 只在数据库第一次创建管理员时生效；之后修改环境变量不会重置已有密码
- 如果不设置 `ADMIN_PASSWORD`，初始密码为 `admin123456`
- 设置了 `ADMIN_PASSWORD` 后，首次登录请用你设置的密码

### 5. 生成公网网址

1. 服务 → **Settings**
2. 找到 **Networking / Public Networking**
3. 点击 **Generate Domain**
4. 得到类似地址：

```text
https://treehole-hotel-production.up.railway.app
```

打开该地址即可使用。

### 6. 上线检查

- 访问 `/api/health`，应返回 JSON：`{"ok":true,...}`
- 页面右上角应显示 **服务器同步**
- 用 `admin` + 你设置的密码登录
- 注册一位旅客、尝试退房、在后台看退房记录
- 重启服务后确认数据仍然存在

---

## 二、备选：Render

网站：https://render.com

项目已提供 `render.yaml`。Render 的持久化磁盘需要付费实例类型（Starter 及以上），免费实例不能保证 SQLite 持久化。

步骤：

1. 把整合目录上传到 GitHub
2. Render 控制台 → **New** → **Blueprint**
3. 连接仓库；Render 会读取 `render.yaml`
4. 按提示设置管理员密码 `ADMIN_PASSWORD`
5. 选择支持磁盘的付费实例类型
6. 点击 **Apply / Deploy**
7. 部署完成后使用 Render 提供的 `onrender.com` 网址

`render.yaml` 已配置：

- Docker 构建
- `/app/data` 持久化磁盘
- `/api/health` 健康检查
- 单实例运行

---

## 三、备选：Fly.io

网站：https://fly.io

适合喜欢命令行的用户，持久化 Volume 支持较好。

```bash
# 安装 flyctl 后
cd treehole-hotel-integrated

fly auth signup
fly launch --no-deploy

# 创建持久化卷（区域可按需修改）
fly volumes create hotel_data --size 1 --region hkg

# 管理员密码
fly secrets set ADMIN_PASSWORD="你的管理员密码"

fly deploy
fly open
```

`fly.toml` 已配置 `/app/data` 挂载和 3000 端口。注意只运行单实例，不要扩容多台机器共享同一个 SQLite。

---

## 四、备选：云服务器 + Docker

适合国内访问、需要完全控制服务器和备份的场景。

1. 购买一台 Linux 云服务器（腾讯云轻量 / 阿里云 ECS / DigitalOcean 等）
2. 安装 Docker 和 Docker Compose
3. 上传 `treehole-hotel-integrated` 整个目录
4. 启动：

```bash
cd treehole-hotel-integrated
ADMIN_PASSWORD="你的管理员密码" docker compose up -d --build
```

5. 开放 3000 端口，或使用 Caddy / Nginx 反代：

- Caddy 示例：`deploy/Caddyfile`
- Nginx 示例：`deploy/nginx.conf`

数据目录为宿主机：

```text
treehole-hotel-integrated/data/hotel.sqlite
```

建议每天备份该文件及同目录 `-wal` / `-shm` 文件。

---

## 五、为什么不推荐 Vercel / Netlify / GitHub Pages

本项目后端使用 **SQLite 文件**持久化数据：

- Vercel / Netlify 是 Serverless，文件系统临时，重启/重新部署会丢数据
- GitHub Pages 只能托管静态页面，不能运行 Node 后端

如果一定要用 Serverless，需要把 SQLite 换成 PostgreSQL / MySQL 等云数据库，并修改数据层。

---

## 六、部署后务必做

- [ ] 修改默认管理员密码
- [ ] 确认持久化 Volume 已挂载到 `/app/data`
- [ ] 确认页面右上角显示「服务器同步」
- [ ] 访问 `/api/health` 正常
- [ ] 注册、退房、重启一次，确认数据保留
- [ ] 配置 HTTPS（Railway / Render / Fly 默认提供；VPS 用 Caddy/Nginx）
- [ ] 定期备份 SQLite

## 七、常见问题

### 页面显示「本机模式」

说明前端没有检测到后端 `/api/health`：

- 确认访问的是部署后的网站根地址，而不是直接打开 `offline.html`
- 确认服务正在运行、端口正确
- 查看浏览器控制台/Network 中 `/api/health` 是否返回 200
- 如果使用反向代理，确认 `/api/` 路径也被转发

### 数据重启后丢失

通常是 Volume 未挂载或挂载路径不是 `/app/data`。检查平台 Volume 设置后重新部署。

### 管理员密码不对

- 如果首次启动时设置了 `ADMIN_PASSWORD`，用该密码登录
- 如果数据库已经存在，修改环境变量不会重置密码；可在管理员后台修改，或删除数据库重新初始化
- 删除数据库会丢失所有住客与退房记录，请先备份

### 健康检查失败

- 确认容器监听 `0.0.0.0:3000`
- `HOST` 应为 `0.0.0.0`
- 平台注入的 `PORT` 不需要手动设置
