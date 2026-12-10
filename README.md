# 跑步模拟器

FduNav 插件：在桌面端设置场景、圈数与配速，生成一段跑步轨迹并交给宿主后台执行，可切页、可取消。

## 功能

| 功能 | 说明 |
|---|---|
| 场景与参数 | 选择运动类型、圈数、单圈距离、配速 |
| 后台执行 | 任务由宿主 `tasks` 服务托管，离开插件页面不影响运行 |
| 取消 | 随时取消，并向服务端发送 `user_cancel` |
| 本地存储 | 参数与凭据保存在插件存储，仅本机可用 |

## 清单

```json
{
  "apiVersion": 1,
  "id": "com.github.narcissus.run-sim",
  "version": "1.3.0",
  "permissions": ["tasks"],
  "accessPermissions": ["net"],
  "hostPermissions": ["https://sport.fudan.edu.cn"],
  "operations": { "entry": "worker.html", "tasks": ["run-sim.timer"] }
}
```

## 安装

FduNav → 插件管理 → 安装插件 → 从压缩包安装，选择 `package.zip`。

## 开发

```bash
npm ci
npm run typecheck
npm run package   # 产出 dist/ 与 package.zip
```

需要 Node 22.12 及以上；Linux / macOS 打包依赖系统 `zip` 命令。

## 限制

- 任务仅在 FduNav 运行时执行，应用关闭即停止
- 凭据以明文保存在插件存储中，仅限本机使用