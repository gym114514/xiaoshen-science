# 条目结构一致性检查（STRUCTURE-CHECK）

> 目的：每个条目都按 `templates/entry.md` 的骨架写，读者在任何一篇都能找到同样的入口：结论 → 机制 → 数据 → 误区 → 怎么做 → 信源 → 更新记录。
> 方法：脚本逐篇检查 front-matter 字段（title / slug / status / tags / updated / sources）+ 正文七个必备部分（一句话结论 / 机制 / 关键数据 / 常见误区 / 那该怎么做 / 信源 / 更新记录），再由人工抽查。

## 2026-12-29 检查（13 条）

| 条目 | 判定 | 信源数 | 七部分 | 结果 |
|---|---|---|---|---|
| `elevator-free-fall-jump.md` 电梯 | 谣言 | 3 | 全 | ✅ |
| `phone-radiation-bedside.md` 手机辐射 | 谣言 | 3 | 全 | ✅ |
| `microwave-metal-spark.md` 微波炉 | 半真半假 | 3 | 全 | ✅ |
| `leftovers-night.md` 隔夜菜 | 半真半假 | 4 | 全 | ✅ |
| `airplane-window-round.md` 飞机舷窗 | 属实 | 2 | 全 | ✅ |
| `subway-window-sealed.md` 地铁车窗 | 属实 | 4 | 全 | ✅ |
| `fish-rice-cost.md` 养鱼米账 | 属实 | 3 | 全 | ✅ |
| `repeated-boiled-water.md` 千滚水 | 谣言 | 3 | 全 | ✅ |
| `food-incompatibility.md` 食物相克 | 谣言 | 2 | 全 | ✅ |
| `snoring-sleep-apnea.md` 打呼噜 | 半真半假 | 3 | 全 | ✅ |
| `sneeze-holding.md` 憋喷嚏 | 谣言 | 3 | 全 | ✅ |
| `overnight-water.md` 隔夜水 | 谣言 | 3 | 全 | ✅ |
| `reheated-leftovers.md` 剩菜反复加热 | 半真半假 | 3 | 全 | ✅ |

- **结果**：13/13 通过——无缺章节、无缺 front-matter 字段；每篇信源 2–4 条（都 ≥2）。
- **说明**：「传言是什么」「事实是什么」是模板里的外层标题，各篇均包含其下的「机制 / 关键数据」；不是每篇都有独立「传言」节（如舷窗/地铁车窗/米账是问题式或数据实验式），属正常差异。
- **本次修改**：无（没有需要补的）。记录本文件即可。
- **后续**：新条目合并前跑一遍同样的检查；可考虑把检查脚本固化为 `ops/structure-check.mjs`（待做）。
