# sculta-blender-exporter

从 Sculta-Pipe 或有序建模历史生成 Blender 工程。以开孔板为例，导出的是**实心板、独立圆柱和未应用的布尔差集**。在 Blender 里移动圆柱，孔会跟着走。需要原始建模步骤，不能从成品 GLB 反推钻头或修改器。

## 从干净目录开始

准备 Node.js 22+ 和 pnpm。只复制本包源码目录（含锁文件、`blender/`、`tests/`、`examples/`，不带 `node_modules/`、`dist/`），进入目录执行：

```sh
pnpm install --frozen-lockfile
pnpm check
pnpm build
pnpm test
pnpm pack
```

以下命令在构建后的包目录运行，使用 POSIX shell。也可将生成的 `.tgz` 和 `examples/` 复制到另一个空项目，用 `pnpm add ./sculta-blender-exporter-0.1.0.tgz` 安装，再把下文的 `node dist/cli.js` 换成 `pnpm exec sculta-blender-exporter`。不依赖公开发版、父仓库、DSH、全局 Sculta 或 Blender 插件。安装好依赖后可离线使用。

## 第一次导出：移动一个孔

[flange.sculta](examples/flange.sculta) 的内容是：

```text
units("m")
flange = box(4,2,0.4) | cut(cyl(0.5,1))
```

1. 先分析。无需安装 Blender，不写工程。下列两条任选一条：

   ```sh
   node dist/cli.js analyze examples/flange.sculta
   node dist/cli.js analyze - < examples/flange.sculta
   ```

   检查 JSON 中的 `unit: "m"`、`parts` 里的 `flange`、`state: "editable"` 和 `operations: ["cut"]`。这只是预判。

2. 自行安装可信的本机 Blender。将下例路径换成**可执行文件的绝对路径**，不要填安装目录、应用包或启动参数。对照环境是官方 Blender 4.5.18 LTS（macOS arm64）与包内依赖 `sculta-3d` 0.4.7；不保证其他版本或平台等价。

   ```sh
   export BLENDER_BIN='/absolute/path/to/blender'
   node dist/cli.js export examples/flange.sculta --blender "$BLENDER_BIN" --out flange.blend
   ```

   成功后看实际版本、各件状态与操作、`distances` 和字节数。目标必须是已有可写目录中的新 `.blend` 文件；发布需要文件系统支持硬链接。已有文件或并发同名创建不会被覆盖。遇到 `WRITE` 先检查目标，重试请换新文件名。

3. 在 Blender 打开 `flange.blend`。选中板，在修改器属性（扳手）里找到 **Boolean → Difference**，记下 Object 框中的圆柱名。不要点 Apply（应用）。
4. 在大纲视图展开 **Sculta Controls**，点亮对应圆柱的眼睛。仅选圆柱，在物体模式的 3D 视图依次按 `G`、`X`、`1`、回车，再隐藏圆柱。切到顶视图：孔中心应从原点移动到 X = 1 m，原处填回。辅助物默认隐藏且不渲染，不要删除它或排除整个集合。
5. 重新选板，关掉布尔修改器的视口显示开关，应恢复 4 × 2 × 0.4 m 的实心板；再开启，偏心孔恢复。可另存副本保留修改。工程不要求自动执行脚本。

## 混合导出：只让指定部件失去修改器

[mixed.json](examples/mixed.json) 用四次严格求值建立三件物体。`.json` 文件自动按历史读取；标准输入中的 JSON 要显式加 `--history`。默认整场景，`--part` 只选一个可寻址的成品原名及必要辅助物，不会把找不到的名称改成整场景。

```sh
node dist/cli.js analyze examples/mixed.json
node dist/cli.js analyze - --history --part flange < examples/mixed.json
node dist/cli.js export examples/mixed.json --part flange --blender "$BLENDER_BIN" --out plate-only.blend
```

| 成品 | 分析 `state` | 允许指定损失且验证通过后 |
| --- | --- | --- |
| `flange` | `editable` | 保留 `cut`，仍可移动孔 |
| `pin` | `base` | 基础网格，原本就没有要重建的修改器 |
| `sample` | `needsBake` | `baked`：第 4 步 `decimate` 的折边结果不等价，整件改用 Sculta 最终网格，不能再调简化比例 |

先试严格导出。下面第一条**预期失败**，返回 `CONSENT`，不交付部分工程。查看 `analysis.parts` 中的 `name`、`loss.op`、`loss.step` 和 `loss.reason`。确认接受 `sample` 的损失后，把它的 **`id`** 粘贴给第二条命令：

```sh
node dist/cli.js export examples/mixed.json --blender "$BLENDER_BIN" --out mixed.blend
```

```sh
SAMPLE_ID='替换为本次整场景报告中 sample 的 id'
node dist/cli.js export examples/mixed.json --blender "$BLENDER_BIN" --out mixed.blend --allow-bake "$SAMPLE_ID"
```

多个部件要逐个重复 `--allow-bake ID`。许可默认为空；不能用名称、通配符、重复值、其他范围的 ID 或基础件 ID。必须正好覆盖此次所需清单。不同意某项时可缩小范围重新分析。若报告标明 `allBaked: true`，工程只有静态成品，没有保留源操作。

**分析通过，导出仍可能要求确认。** Blender 重开后若发现可归属的几何偏差，本次停止；查看最新 `CONSENT` 的 `analysis`，新增偏差有与输入及 Blender 程序身份关联的新 ID。保持输入、范围和程序不变，重新决定是否接受完整清单，再手动发起新请求。不要用旧分析的 `editable` ID，或自动批准所有损失。重放失败、归属不明、缺件、引用损坏、烘焙后仍不等价、进程错误和超限均不能用许可绕过。

## Node.js API（ESM）

把下例保存为 `convert.mjs`，在设置好上述环境变量的终端执行 `node convert.mjs`。库只返回字节，示例用排他创建避免覆盖；需要命令行的暂存发布行为时请直接用 CLI。

```js
import { readFile, writeFile } from 'node:fs/promises';
import { analyze, exportBlend, BakeRequired } from 'sculta-blender-exporter';

const source = await readFile('examples/flange.sculta', 'utf8');
const input = { source, part: 'flange' };
console.log(await analyze(input));
if (process.env.BLENDER_BIN) {
  try {
    const { bytes, report, distances } = await exportBlend(input, {
      blender: process.env.BLENDER_BIN,
      allowBake: [],
    });
    await writeFile('api-flange.blend', bytes, { flag: 'wx' });
    console.log(report, distances);
  } catch (error) {
    if (error instanceof BakeRequired) console.error(error.analysis.parts);
    throw error;
  }
}
```

整场景历史改用 `const input = { source: JSON.parse(await readFile('examples/mixed.json', 'utf8')) };`，去掉原来的 `source` 和 `input` 两行。`allowBake: [sampleId]` 等同对应的 CLI 许可，`sampleId` 应来自人工核对后的同范围报告。可传 `analyze(input, signal)` 和 `exportBlend(input, { blender, signal })` 取消任务。CLI 成功在标准输出写 JSON，失败在标准错误写 `code`、`message` 等并非零退出；库错误可检查 `BlendError.code`。

历史要求 `schemaVersion: 1`、精确的 `engineVersion` 和有序 `steps`；不匹配不换引擎。`eval` 步含 `code` 和可选 `unit`，事务如 `{"kind":"tx","action":"checkpoint","tag":"before"}`，也可 `rollback`、`undo`、`reset`，只有检查点和回滚可带标签。局部工具要在同一步定义并使用；之后同名赋值不替换旧引用。支持有限算术、简单非递归宏和有界推导，不保留实时公式。CLI 输入为 UTF-8 普通文件或标准输入，最多 4 MiB；每段代码最多 65,536 个 UTF-16 码元，历史最多 2,048 步、代码合计最多 1,048,576 个码元。不要在模型里放外部资源读取、脚本、程序路径、输出选项或许可。

## 哪些操作值得尝试

下表以源码 `tests/matrix.sculta` 的编辑样例和原生几何对照为边界，不代表同名操作的所有参数或组合都能保留。最终以当前输入的重开验证为准。

| 操作 | 代表形状与边界 |
| --- | --- |
| `box`、`cyl`；`cut`、`add`、`intersect` | 基础网格；圆柱贯穿板、独立双孔、部分重叠盒的并与交。工具高度 1 和 2 即使切出同样的孔也应保留区别。 |
| `array` / `pattern_linear` | 开孔板沿 X 步长 5、数量 3（含首件），总长 14。要求副本分离，不能靠阵列代替布尔融合。 |
| `radial` / `pattern_radial`；`mirror` | 非对称盒绕 Z 轴半径 3 排 4 份，角度由旋转参考控制；镜像为偏离 X、Y 或 Z 对称面的分离盒。居中重合、相交不作保证。 |
| `bevel` | 长方体 `vertical`、`top_rim`、`bottom_rim`、`all` 单段，竖边另测三段；`sharp`、`outer_rim` 有盒体几何对照，不推及任意选边。 |
| `shell`、`solidify` | 4 × 2 × 1 盒，厚 0.1，向内（`offset=-1`），开顶或封闭体积约 1.844 或 2.528。先竖边倒角 0.2 再开顶抽壳的内壁不同，不按可编辑栈处理。 |
| `subsurf`；`revolve` | 单位盒一级非折痕细分体积约 0.416667，可能附加三角化；一级折痕盒另有几何对照。旋转为半径 1 至 2、高 1 的闭合矩形母线绕 Z 整圈 32 段，不推及开放或自交轮廓。 |
| `deform`；`bisect` | 原生几何对照：`subdivs=1` 的 X/Y/Z 扭转、弯曲 10° 或渐缩系数 0.2；法向 `(0,0,2)`、偏移 0.2 的两侧切割。预细分与上游拓扑可能冲突，不等同任意堆叠可编辑。 |
| `decimate` / `lod`、`remesh` | 需烘焙。4 × 2 × 1 盒简化比例 0.5 的源体积约 2.667，Blender 原生约 1.333；重网格 0.25 的源 X 尺寸约 4.036，Blender 体素结果约 4。 |

### 如何判断初始几何是否合格

单位可为 `m`、`cm`、`mm`、`um`、`in`、`ft`。按单件世界空间比较，40 × 30 × 5 mm 对应 0.04 × 0.03 × 0.005 m，不要再手动缩放。设参考包围盒对角线 `D` 以米计，验收门槛为：

- 轴向边界与关键特征位置、半径误差不超过 `max(1e-10 m, 1e-5 × D)`；小特征还需局部尺度检查。
- 非零体积闭实体的体积相对误差不超过 `1e-4`。
- 两个方向从顶点、边中点及面内采样到对方表面的最大距离不超过 `max(1e-10 m, 1e-4 × D)`。

采样不是数学上的全曲面证明。极小特征、复杂相交、非平面多边形的不同三角划分和超出计算预算的模型都可能失败。请同时检查孔位、壁厚和副本数。只比较初始结果，不保证任意后续编辑仍为有效实体，也不保证材质节点、UV、动画或完整参数化历史往返。
