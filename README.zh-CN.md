![DSH Sculta Studio 封面：将 Orbit 35 相机的实体与线框视图拼合展示](https://raw.githubusercontent.com/WeirLabs/dsh-sculta-studio/main/assets/readme/studio.webp)

# DSH Sculta Studio

[English](https://github.com/WeirLabs/dsh-sculta-studio/blob/main/README.md) · **简体中文** · [安装](#安装) · [导出](#导出) · [反馈问题](https://github.com/WeirLabs/dsh-sculta-studio/issues)

在 DeepSeek Harness 里描述你想做的模型，**一边对话，一边在会话侧栏查看可交互的 3D 预览**。拖动旋转、滚动缩放，或切换到线框检查结构。每次修改成功，预览都会更新。

## 同一台相机，两次修订

封面把 **Orbit 35** 的实体与线框视图拼在了一起。下面是实际侧栏截图：从左边的机身和镜筒，到右边装好镜片、取景器和快门的相机。

| 修订 2 · 机身与镜筒 | 修订 3 · 镜片与操控部件 |
| :--- | :--- |
| ![Orbit 35 修订 2：7 个部件，处于历史只读模式，可返回最新修订或创建副本](https://raw.githubusercontent.com/WeirLabs/dsh-sculta-studio/main/assets/readme/revision-2.webp) | ![Orbit 35 修订 3：18 个部件，已加入镜片、取景器和快门按钮](https://raw.githubusercontent.com/WeirLabs/dsh-sculta-studio/main/assets/readme/revision-3.webp) |
| **7 个部件。** 回看旧设计时，最新修订保持不变。 | **18 个部件。** 展开「部件」，可以隐藏握把，或单独聚焦镜片。 |

想试试另一种镜头？打开「修订历史」，选中修订 2，点击「创建副本」。在新标签页里继续修改，原来的修订 3 仍然保留。

## 安装

需要 DeepSeek Harness `^0.3.0-rc.2` 和 Node.js 22 或更高版本。如果之前安装过 WeirLabs 的本地版本，请先停用旧插件包。

1. 在 DSH 中打开「插件 → 添加插件」。
2. 从 npm 安装时输入 `dsh-sculta-studio@0.2.2`。本地安装时，选择[从源码构建](#从源码构建)得到的 `.tgz` 文件。
3. 启用 **DSH Sculta Studio**，在会话右侧栏打开同名标签页。

## 试着做一台相机

把下面两段话分两次发给助手。先确认机身比例，再加镜头和按钮。示例用于演示建模过程，生成的细节可能与截图不同。

> 用 Sculta 新建模型 Orbit 35。做一个 116 × 38 × 61 毫米的蓝色相机机身，竖直棱边倒圆角。加上银色顶板和黑色握把，每个部件单独命名。

> 在正面加一个黑色镜筒，配橙色装饰环和深蓝色镜片。顶部加取景器和红色快门按钮。保持机身尺寸不变。

点「重置视角」可以让整台相机回到画面中央。如果同一会话里有多个模型，在下一条消息里指明要修改的模型名。

## 导出

在要保存的修订上点击「导出」。先选整个模型或单个部件，再选格式，输入相对于工作区的新文件路径，例如 `orbit-35.glb`。

![Orbit 35 修订 3 的导出面板：范围选择整个模型，格式选择 GLB](https://raw.githubusercontent.com/WeirLabs/dsh-sculta-studio/main/assets/readme/export.webp)

| 用途 | 格式 | 说明 |
| :--- | :--- | :--- |
| 分享三维预览 | GLB | 几何体和材质保存在同一个文件中 |
| 继续 CAD 设计 | STEP / STP | 同一种格式的两种扩展名 |
| 准备 3D 打印 | STL / 3MF | 导入切片软件后检查尺寸和朝向 |
| 交换网格模型 | OBJ / FBX | OBJ 只导出几何体，不附带 MTL 文件；静态 FBX 需要 Blender |
| 分享图片 | SVG / PNG | 分别用于矢量图纸和渲染图 |

**隐藏部件不等于排除导出。** 侧栏里的显隐和视角设置不影响导出结果。如果只需要镜片，请在「范围」中指定该部件。插件不会覆盖已有文件。

导出**静态 FBX** 前，在「插件 → DSH Sculta Studio」中输入本机可信 Blender 可执行文件的绝对路径并完成检测。重新打开导出面板，确认允许本次运行 Blender。其他格式不需要 Blender。

## 引擎版本

插件默认安装 [Sculta](https://github.com/wrong-nebula/sculta) `0.4.7`。安装后，本地几何运算可以离线进行；检查 npm 更新或安装其他版本需要联网。在「Sculta 引擎」中切换默认版本时，已有模型继续使用原来的引擎。

## 从源码构建

准备好 Node.js 22 或更高版本和 pnpm。要构建某个 npm 发布版本，请在 [WeirLabs/dsh-sculta-studio](https://github.com/WeirLabs/dsh-sculta-studio) 中切换到对应的 `v<版本号>` 标签，然后在仓库根目录执行：

```sh
pnpm install --frozen-lockfile
pnpm check
pnpm build
pnpm test
pnpm pack
```

## 许可证

本项目采用 [GPL-3.0-or-later](https://github.com/WeirLabs/dsh-sculta-studio/blob/main/LICENSE) 许可证。安装包内含许可证全文与第三方许可声明。
