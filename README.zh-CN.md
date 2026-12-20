# Factorio Mod Studio

[English](README.md) · [Русский](README.ru.md) · [Deutsch](README.de.md) · **简体中文** · [Українська](README.uk.md) · [Polski](README.pl.md) · [Français](README.fr.md) · [Español](README.es.md)

**为 [Factorio](https://factorio.com) 模组作者打造的本地工作台。** 创建模组、在游戏之前发现它的错误、翻译它、打包干净的发行版，
并用隔离的模组组合试运行——可以在独立的应用窗口中、命令行中或浏览器中操作。一切都在你自己的电脑上运行，与你常用的代码编辑器并行使用。

> **早期版本（[0.5.0](CHANGELOG.md#050)）。** 逻辑已有测试覆盖；`smoke` 已在 Linux（CI）上用 Factorio 1.1、2.0 和 2.1 验证，`run` 已在 Windows 上用 2.1 验证；macOS 尚未验证。非常欢迎反馈和错误报告。
> 桌面应用已在 Windows 和 Linux（已在 Fedora 45 + KDE Plasma 上验证）上可用；macOS 版本已构建，但尚未验证。
> 非官方社区项目，与 Wube Software 无关。“Factorio”是 Wube Software Ltd. 的商标。
>
> 这是简介部分的翻译。完整文档为[英文版](README.md#documentation)；如有出入，以英文 README 为准。

在 **0.5** 中，你可以预览版本号和更新日志的改动，再用独立的 Factorio 配置测试打包好的 ZIP。上传前，Studio 会再次校验压缩包。

![Copper Workshop 的 ZIP 已通过 Factorio 冒烟测试](docs/images/build.png)

<details>
<summary>查看 Studio 0.5 中的 Copper Workshop 示例</summary>

| 熔炉属性 | 配方卡片 |
| --- | --- |
| ![熔炉属性](docs/images/blocks.png) | ![配方卡片](docs/images/prototypes.png) |

| Lua 编辑器 | 图形和图标 |
| --- | --- |
| ![Lua 编辑器](docs/images/files.png) | ![图形和图标](docs/images/resources.png) |

| 英俄对照翻译 | 路径和模块错误 |
| --- | --- |
| ![英俄对照翻译](docs/images/localization.png) | ![路径和模块错误](docs/images/problems.png) |

| 发布检查清单 | 版本号和更新日志预览 |
| --- | --- |
| ![发布检查清单](docs/images/overview.png) | ![版本号和更新日志预览](docs/images/prepare-release.png) |

</details>

## 功能

- **无需从零编写内容。** 20 种构件（护甲、敌人、传送带等级、机器、载具……）复制自游戏原版：用滑块选颜色，在属性面板中改数值，换上自己的图标，安全地重命名或删除，一键在测试地图上进游戏试用。
- **几秒钟创建模组。** 适用于 Factorio 2.0 和 2.1 的模板（空模组、物品 + 配方、实体、运行时脚本；除实体外也支持 1.1），开箱即可通过所有检查。
- **在游戏之前发现错误。** `info.json`、更新日志、缩略图、损坏的 `__mod__/` 路径和 `require`、缺失或有误的翻译——都附带文件和行号。
- **查看任意模组的内部。** 工作室（独立窗口或浏览器）：文件树、带实时检查的 Lua 编辑器、模组定义的原型和配方、它的图形和声音，以及没有被任何地方引用的文件。
- **安全地导入模组。** 添加单个模组或整个模组文件夹（例如 Factorio 自己的 `mods` 文件夹）：复制任何内容之前都会先检查。
- **轻松翻译。** 原文与译文并排的编辑器，带每种语言的进度、占位符检查，以及来自你以往翻译的建议。
- **干净的发行版。** 目录结构正确的 `NAME_VERSION.zip`，只有在模组通过检查时才会生成。
- **测试时不动你的游戏。** 为每个配置使用隔离的模组组合启动 Factorio 或无界面冒烟测试；你平时的模组文件夹不会被改动。可在 CI 中使用。
- **更快地读日志。** 将 Factorio 日志浓缩为错误和警告，合并重复项，并附带文件、行号和提示。

## 路线图

项目现状与下一步计划。版本号是目标而不是日期；顺序取决于反馈，所以如果某一项对你很重要（或这里缺少了什么），
请[提交 issue](https://github.com/4a11/factorio-mod-studio/issues)。

**0.1。** 命令行（`new`、`add`、`validate`、`pack`、`prepare` / `run`、`smoke`、`log`、`factorio`）和工作室——独立窗口或浏览器中均可使用，界面支持 8 种语言：概览、文件、原型、资源、本地化、问题和构建标签页；20 个构件（护甲、敌人、传送带等级、机器、载具……）均为原版的换色副本，已在 Factorio 2.1 中验证；整个模组文件夹添加前会先检查。

**0.2：可以交给大家使用**
- [x] 桌面应用全面可用：加入 Windows、Linux 和 macOS 的发行压缩包，每个系统都有可双击启动的文件，并与命令行合为一个程序（双击打开窗口）；*已在 Windows 和 Linux（Fedora 45、KDE Plasma）上验证；macOS 版本已构建，欢迎反馈*
- [x] 用 Factorio 1.1、2.0 和 2.1（包括无界面服务器）验证 `run` 和 `smoke`；*`run` 已在 Windows 上用 2.1 验证，`smoke` 已在 CI 的 Linux 无界面服务器上用 1.1、2.0 和 2.1 验证；macOS 尚未验证*
- [x] 运行或冒烟测试之后同时读取 `factorio-current.log`，并在“问题”和“输出”中显示其中的错误
- [x] 模板生成的原型（实体、运行时脚本）在游戏中实际加载过，而不只是按文档编写; *四个模板均可在 Factorio 2.1 中加载*
- [x] 一行命令安装：工具发布到 NuGet（`dotnet tool install -g FactorioModStudio.Cli`），无需克隆仓库; *已发布：0.2.0*
- [x] 由工作室安装 Factorio 版本：`fmstudio factorio install 2.0` 下载免费的无界面服务器（Linux、WSL、CI），`smoke` 会自动找到它，“构建”标签页中也可以安装；*CI 中已用 1.1、2.0 和 2.1 的真实下载完成冒烟测试*

**0.3：查看和编辑内容**
- [x] 基于游戏自身数据（`--dump-data`）的“原型”标签页：模组真正创建和修改了什么，包含所有数值，也包括用 `table.deepcopy` 复制的原型；“哪个模组修改了这个物品，改成了什么？”; *已在 0.2.1（预览版）中*
- [x] 构件属性面板：生命值、速度、物品栏、伤害……以“原版 → 你的值”字段显示，并写回构件的 Lua; *已在 0.2.1（预览版）中*
- [x] 在游戏中快速试用：一个按钮在测试地图上启动 Factorio，新内容已放在物品栏中; *0.3.0 中提供*
- [x] 安全地重命名或移除构件：文件、require、翻译键、图标和所有引用一起修改; *已在 0.2.1（预览版）中*
- [x] 用滑块选择构件颜色，添加前预览换色后的图标; *0.3.0 中提供，还可使用自己的图标*
- [x] 新构件的翻译：其键加入模组的所有语言，并在“本地化”标签页中标为未翻译; *0.3.0 中提供*

**0.4：顺手的编辑器**
- [x] 在 `control.lua` 中，Ctrl+Space 可补全 API 名称和事件。内联提示显示事件说明和 `script.on_event` 参数。
- [x] 默认配置的依赖状态已实现（PR #2）。完整依赖图归入模组集合计划。
- [x] 可修正唯一匹配的资源路径的大小写，并补充默认语言中缺失的键。这两种修改均可撤销。
- [x] 在配方视图中显示本体和依赖模组的图标。


**0.5：发布流程**
- [x] 一步完成版本号提升和更新日志条目（`fmstudio bump patch|minor|major`）
- [x] 上传到 Factorio 模组门户（可选，使用你自己的 API 密钥）
- [x] 现成的 GitHub Actions 工作流（`fmstudio init --ci`）：每次 push 时检查、打包并进行冒烟测试
- [x] “构建”页：选择配置、额外模组和存档；可对比的运行历史

**0.6：图形**
- [ ] 工作室内的精灵图编辑器：创建和编辑图标与精灵图，并直接在工作室中制作动画（帧、精灵表、实时预览）

**0.7：模组界面**
- [ ] 添加独立的**界面**选项卡，内置基于 [Factorio Menu Designer](https://github.com/echochamber/factorio-menu-designer) 的设计器。可从**文件**选项卡打开 `.fui.lua` 布局。
- [ ] 支持预览和校验布局、编辑属性以及在导出前查看生成的 Lua 代码。在 Factorio 中测试菜单。

**0.8：Blender**
- [ ] 添加 Blender 适配器，从 Blender 模型渲染物品图标和建筑动画精灵图，并将它们导入模组。

**0.9：模组集合与依赖关系**
- [ ] 保存包含各模组确切版本的配置，并在空白工作区中还原该集合。
- [ ] 查看模组依赖关系。选择物品即可查看哪些配方产出它、哪些科技解锁这些配方，以及哪些配方消耗它。

**1.0：发布标准**
- [ ] 在全新安装的环境中按指南创建机器，添加配方、翻译和图形，在 Factorio 中测试并生成发布用 ZIP 包。
- [ ] 打开并打包 Studio 0.4 项目，保留手动修改的 Lua 代码。导入失败或与外部编辑器发生冲突后，可以恢复且不丢失工作成果。
- [ ] 列出已测试的操作系统和 Factorio 版本组合、macOS 启动测试结果，以及可视化编辑器支持的原型。

**以后**
- 公开的插件 SDK 和插件市场
- 地图编辑器：新的星球与地表、生物群系（通过 autoplace 和噪声表达式决定哪些地块、装饰物、资源和敌人出现在哪里）以及地图生成设置，并可预览生成的地形
- 通过独立的补丁模组调整平衡，并可查看其 Lua 代码。
- 基于同一 API 的编辑器扩展（VS Code）

## 为什么

编辑 Lua、调试和单元测试已经有很好的工具（例如 VS Code 的 *Factorio Modding Tool Kit* 和 *FactorioTest*）。
仍然繁琐的是它们之间的“胶水”工作：正确的发行版 zip、可复现的启动模组组合、在大量日志中找出唯一真正的错误、彼此不同步的翻译。
Factorio Mod Studio 负责的正是这些胶水工作。

## 快速开始

**桌面应用：** 从 [Releases](https://github.com/4a11/factorio-mod-studio/releases/latest) 下载适合你系统的压缩包并解压，无需安装 .NET。双击 `FactorioModStudio.exe`（Windows）、`Factorio Mod Studio.app`（macOS）或 `Factorio Mod Studio.desktop`（Linux）：工作室会在独立窗口中打开，旁边会生成一个存放模组的 `mods` 文件夹。Linux 和 macOS 首次运行前需要做什么，请见发行说明。

**从源码构建**（需要 [.NET 10 SDK](https://dotnet.microsoft.com/download)）：

```sh
git clone https://github.com/4a11/factorio-mod-studio
cd factorio-mod-studio
dotnet run --project src/FactorioModStudio.Desktop -c Release   # 模组放在 ./mods
```

**作为 .NET 工具安装**（需要 [.NET 10 SDK](https://dotnet.microsoft.com/download)）：

```sh
# 1. 安装 `fmstudio` 工具（只需一次）
dotnet tool install --global FactorioModStudio.Cli

# 2. 在任意文件夹中创建模组并打开工作室
cd ~/factorio-dev
fmstudio new my-mod --template item-recipe   # 在 ./mods/my-mod 中生成可直接运行的模组
fmstudio ui                                  # 在浏览器中打开 ./mods 中的所有模组
```

典型流程：使用浏览器中每个模组顶部的按钮，或在模组文件夹的终端中执行同样的操作：

```sh
cd mods/my-mod
fmstudio validate      # 哪里有问题，附带文件和行号
fmstudio pack          # dist/my-mod_0.1.0.zip
fmstudio smoke         # 以无界面方式加载 600 tick；出现任何错误即失败
fmstudio run           # 只带这个模组及其依赖启动 Factorio
```

Factorio 会被自动找到（常见安装目录、`FACTORIO_PATH`，或在界面中添加的安装）；会使用与模组 `factorio_version` 相匹配的版本。

## 文档

完整文档（命令、配置、工作室各标签页、检查规则、API）为[英文版](README.md#documentation)。

## 许可证

[MIT](LICENSE)
