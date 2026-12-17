![DSH Sculta Studio · 实体与线框视图](https://raw.githubusercontent.com/WeirLabs/dsh-sculta-studio/main/assets/readme/studio.webp)

# DSH Sculta Studio

[English](https://github.com/WeirLabs/dsh-sculta-studio/blob/main/README.md) · **简体中文** · [安装](#安装) · [工作区](#工作区) · [导出](#导出) · [作品展示](#作品展示) · [反馈问题](https://github.com/WeirLabs/dsh-sculta-studio/issues)

DSH Sculta Studio 是 DeepSeek Harness 的三维建模插件。在对话中描述尺寸、形状和修改要求，**在会话侧栏实时查看交互式 3D 预览**。每个会话可以管理多个模型，分别保留修订历史和导出记录。

## 安装

适用于 DeepSeek Harness 桌面版 `^0.3.0-rc.2`。如果已安装旧版 WeirLabs 本地插件包，请先停用旧包。以下方式任选其一。

### 从 npm 下载安装包

在终端中运行：

```sh
npm pack dsh-sculta-studio@latest
```

npm 会把 `dsh-sculta-studio-<版本号>.tgz` 下载到当前目录。在桌面版打开「插件 → 添加插件」，填入该文件的绝对路径，确认安装并启用 **DSH Sculta Studio**。

也可以跳过下载，在「添加插件」中直接输入 `dsh-sculta-studio@latest`。如果 npm 尚未提供该版本，可[从源码构建](#从源码构建)安装包。

### 用桌面版命令直接安装

在 macOS 的「DeepSeek Harness」菜单或 Windows 的「应用」菜单中选择「管理 dsh 命令… → 安装」。完全退出桌面版，打开新终端并运行：

```sh
dsh plugin --profile desktop add dsh-sculta-studio@latest
```

重新启动桌面版，在「插件」中确认 **DSH Sculta Studio** 已启用。这里需要桌面版提供的 `dsh` 命令；独立安装的 npm 版 CLI 不能管理 `desktop` 配置。直接运行 `npm install` 也不会把插件注册到桌面版。

## 工作区

在会话右侧栏打开 **DSH Sculta Studio**。告诉助手要创建或修改的模型、尺寸和单位。每次编辑成功后，预览会自动更新。

| 操作 | 使用方法 |
| :--- | :--- |
| 查看模型 | 拖动旋转、滚动缩放。打开「网格」或「线框」检查结构，点「重置视角」查看全貌。 |
| 检查部件 | 悬停查看名称，单击或轻触选中，双击聚焦。也可以在「部件」列表用键盘选中名称。点画布空白处或在检查区按 `Esc` 取消选择。 |
| 查看内部结构 | 用「隐藏」移开遮挡物，或用「隔离」只看选中项。「退出隔离」恢复先前的显隐，「全部显示」也会恢复手动隐藏的部件。 |
| 管理多个模型 | 点 `+` 新建模型，用标签页切换。在对话中指明要编辑的模型名。 |
| 保留不同方案 | 在「修订历史」中只读查看旧版本。要从该版本继续编辑，点「创建副本」，原模型保持不变。 |

选中后可核对画面实际显示的修订、X/Y/Z 方向尺寸、顶点数、面数和水密性。面数按建模数据统计，不是渲染三角形数。部分实例缺少独立统计时会显示「不可用」，仍可聚焦、隐藏或隔离。预览选择不会指定助手下一次修改的目标。

## 导出

选中要保存的修订，点「导出」，选择整个模型或单个部件以及文件格式。输入相对于工作区的新文件路径，如 `model.glb`，再点「保存新文件」。插件不会覆盖已有文件。

![导出面板：选择导出范围与文件格式](https://raw.githubusercontent.com/WeirLabs/dsh-sculta-studio/main/assets/readme/export.webp)

| 用途 | 格式 | 说明 |
| :--- | :--- | :--- |
| 分享三维预览 | GLB | 几何体和材质保存在同一个文件中 |
| 继续 CAD 设计 | STEP / STP | 同一种格式的两种扩展名 |
| 准备 3D 打印 | STL / 3MF | 导入切片软件后检查尺寸和朝向 |
| 交换网格模型 | OBJ / FBX | OBJ 只导出几何体，不附带 MTL 文件；静态 FBX 需要 Blender |
| 在 Blender 中调整修改器 | BLEND | 根据所选修订的建模历史重建支持的操作 |
| 分享图片 | SVG / PNG | 分别用于矢量图纸和渲染图 |

**「整个模型」会包含所有部件，即使它们已隐藏或在隔离模式下不可见。** 要单独导出一个部件，请在「范围」中选择它。预览中的选中项和相机设置不影响导出结果。

上表中的八种原生格式无需 Blender。导出**静态 FBX**（材质可能有差异）或 **BLEND** 前，在「插件 → DSH Sculta Studio」中输入本机可信 Blender 可执行文件的绝对路径，点「检测并保存」。插件不会安装 Blender。两种格式分别检测；如果以前只检测过 FBX，请重新检测以启用 BLEND。重新打开「导出」面板。每次转换都需要你授权，助手发起的请求也不例外。

### 导出 Blender 工程

1. 选择 BLEND，输入 `mount.blend` 等新路径。点「分析 .blend 导出」查看预计结果。分析不会运行 Blender，也不会写文件。
2. 逐件查看「待烘焙」的原因。烘焙会保留最终网格，但**该部件会失去全部修改器**。默认不勾选。若接受，请逐件勾选「允许烘焙此部件」，再点「核对选择」。如果全部部件都烘焙，工程就是全静态的。
3. 确认修订、范围、路径和损失后，授权本次运行并点「保存新文件」。插件会重开工程进行验证。若发现还有其他部件需要烘焙，本次不交付文件。请查看更新后的清单，重新勾选并再次授权导出。

![保存前核对混合导出中的可编辑部件和烘焙部件](https://raw.githubusercontent.com/WeirLabs/dsh-sculta-studio/main/assets/readme/blend-review-zh.webp)

助手可通过 `sculta_export` 请求 `format: "blend"`。`allowBake` 只列出部件 ID，不能代替运行授权。在模型的导出记录中可查引擎和 Blender 版本、保留的修改器、基础网格和烘焙原因。插件仅在获授权的本地工作区新建文件（上限 32 MiB），不会远程发布。

### 在 Blender 4.5.18 LTS 中移动一个孔

选中板，在「修改器 → 布尔 → 差集 → 物体」中找到切割体，不要应用修改器。在大纲视图展开 **Sculta Controls**，点亮对应切割体（图中为 `02 cut · Mount`）旁的眼睛，只选中它。在物体模式下，将鼠标移到视口，依次按 `G`、`X`，向右移动后单击确认。孔会跟着移动，原孔自动填回。切换该布尔修改器的视口显示开关，可关闭和恢复这个孔。

| 原始板件 | 移动切割体后 |
| :--- | :--- |
| ![板件和未应用的布尔修改器](https://raw.githubusercontent.com/WeirLabs/dsh-sculta-studio/main/assets/readme/blend-original.webp) | ![线框切割体和孔一起移动](https://raw.githubusercontent.com/WeirLabs/dsh-sculta-studio/main/assets/readme/blend-moved.webp) |

支持一定参数范围内的布尔、直线和径向阵列、镜像、选边倒角、抽壳、加厚、细分和轮廓旋转成型。副本重叠时结果可能不等价，重网格需要烘焙。不支持无损 CAD 往返，也不能从成品 GLB 反推建模操作。参数限制及无需 DSH 的本地 CLI（`analyze`、`export`）和 Node API（`analyze`、`exportBlend`）示例见[独立导出包使用指南](packages/sculta-blender-exporter/README.md)。

## 引擎版本

插件默认安装 [Sculta](https://github.com/wrong-nebula/sculta) `0.4.7`。安装后，本地几何运算可以离线进行；检查 npm 更新或安装其他版本需要联网。在「Sculta 引擎」中切换默认版本时，已有模型继续使用原来的引擎。

## 作品展示

| Orbit 35 · 机身与镜筒 | Orbit 35 · 完整装配 |
| :--- | :--- |
| ![相机机身与镜筒的侧栏预览](https://raw.githubusercontent.com/WeirLabs/dsh-sculta-studio/main/assets/readme/revision-2.webp) | ![完整相机的侧栏预览](https://raw.githubusercontent.com/WeirLabs/dsh-sculta-studio/main/assets/readme/revision-3.webp) |

## 从源码构建

准备好 Node.js 22 或更高版本和 pnpm。在 [源码仓库](https://github.com/WeirLabs/dsh-sculta-studio) 根目录执行以下命令。如需复现已发布版本，请先切换到对应的 `v<版本号>` 标签。

```sh
pnpm install --frozen-lockfile
pnpm check
pnpm build
pnpm test
pnpm pack
```

构建完成后，在桌面版「插件 → 添加插件」中填入仓库根目录下生成的 `.tgz` 文件的绝对路径。

## 许可证

本项目采用 [GPL-3.0-or-later](https://github.com/WeirLabs/dsh-sculta-studio/blob/main/LICENSE) 许可证。安装包内含许可证全文与第三方许可声明。
