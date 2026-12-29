---
title: "AI Agent 时代，数据库社区真的定义了“新问题”吗？"
short_title: "Agent 时代的数据库新问题"
description: "讨论 Agent 给数据库带来了哪些新的负载，又有哪些问题尚待定义。"
category: Chinese
date: 2026-08-07
updated: 2026-12-20
lang: zh-CN
tags:
  - ai-agent
  - database
  - agent-memory
  - agent-trace
  - ai-infra
---
p.s. 本文最早写自 2026 年中，于 2026 年末重新改写。

进入 2026 年，Agent 已经是最火的技术话题。传统 Infra 圈的人都在往这个领域靠，就我熟悉的数据库领域来说，便冒出了不少"agent-native database"之类的概念：Agent 要存状态、要记忆、要留执行记录，所以这是数据库人的机会。回过头看，这些到底是增量机会，还是新瓶装旧酒？

我的判断比较直接：Agent infra 的很多问题，Agent infra 自己就能解决，而且解决得不错；数据库社区拿"Agent-oriented / Agent-first / Agent-ready database"往上套，套出来的多半是存量技术在新场景上的组合，谈不上领域断点，甚至都没人用，哈哈哈 :D

举例来说，Agent trace 是日志加对象存储，Agent 数据沙箱来自于快照（这个应该比较有用，虽然原先数据库很容易实现，但是基本没有这个功能），Agent memory 是检索加物化视图，负载特征甚至比传统场景更简单。真正有价值的方向，是往 LLM 算法那边靠，解决模型侧的问题。数据库内核和数据存储背景的人要做这件事，先补算法和数据体系的课——最好别拿着锤子，看见什么火就想敲两下。

## Agent Trace：一个被搞复杂了的日志管理问题

SmithDB 是个好例子，但它的好恰恰说明问题没那么新。一次 Agent 运行有数百个嵌套 span，开始事件和结束事件可能隔几个小时[1]。等结束才写，用户想看卡在哪一段就看不到；开始就写，下午补上的输出和耗时怎么和上午那条记录对上？

SmithDB 的答案是对象存储做后端、元数据服务记段的位置和时间范围，LangChain 自己称之为"以对象存储为后端的 LSM"[1]。看到这里，做存储的人应该很熟悉：append-heavy、按 run 聚合、更新是补写而非随机写、查询按时间范围扫段。对象存储便宜，LSM 合并能摊薄写放大，元数据服务做索引，这套组合在日志和时间序列系统里已经用了十几年。

所以我想问的是：这里的"新"到底新在哪？数据模型没变，还是宽表加时间戳；一致性模型没变，还是最终一致、按 run 收敛；查询语义没变，还是范围扫描加聚合。变的是数据来源和字段含义，这属于应用层的事。说"Agent 带来了全新数据类型"的人，往往说不清这个类型在存储引擎层面和日志有什么本质区别；说"Trace 就是日志"的人，又容易把补写更新的代价一笔带过。两边都没说到点上。点上其实是：这组负载对存储引擎的要求比典型 OLTP 低，现有机制覆盖得了。

这个领域的主要玩家和收费模式也能佐证这一点。下表里，厂商的计费单位主要是 span、trace、GB 和席位，而非传统数据存储擅长的长周期、大容量、高性能、高可用场景。

|Vendor|Ecosystem|Storage|Execution|Billing Unit|
|---|---|---|---|---|
|LangSmith|LangChain, LangGraph|SmithDB LSM, vortex files on OBS + PG metadata|DataFusion|per trace + per seat|
|Arize AX|Phoenix, OpenInference|Iceberg|ADB|per span + per GB|
|Logfire|Pydantic|Parquet|DataFusion|per span|
|Braintrust|Autoevals|Brainstore|Brainstore|per GB + per score|
|Databricks|MLflow, Unity Catalog, etc|Delta on S3|Photon SQL|compute + storage|
|Langfuse|ClickHouse+|ClickHouse MergeTree|ClickHouse|cloud / usage time?|

在这些产品的基础上，我们做了一个小型 benchmark，结果如下：

|Vendor|Time to visible (s)|1M rows/month ($)|19K rows/s/day (K$)|
|---|---|---|---|
|LangSmith|60|489|821|
|Logfire|6–18|0|3.3|
|Databricks|3|0.37|0.6|
|Arize AX|?|60|36|
|Braintrust|?|12|19.7|

从这个成本对比里，我得到的结论是：数据存储主要是实现手段，盈利关键点不在底层数据基础设施上，而在云原生生态和前端调试工具。同时，国外软件毛利远高于国内，国外大厂其实没有太大动机去抠细节降成本，他们更注重端到端功能和用户粘性。视角不同，国内圈子一般从技术角度看"我们能达成什么效果、有多快、多先进"，老外一般问"这个功能好用吗、能省多少人力、提高多少业务效率"。这种 gap 放大了技术圈对这个领域的想象空间。

## Agent Memory：检索问题被包装成了存储问题

讨论 Agent memory 时，我们习惯做个假设：存储几乎不要钱（因为 memory 本身已经是语义级抽象的结果）、检索不花时间（因为数据规模小）、只要上下文足够长（在 LLM 窗口之内），过去的事一字不落交给模型，LLM 就能产生不错的结果。不过 Liu 等人的工作提醒我们，相关信息在上下文中的位置会影响模型表现[2]，也就是所谓的上下文遗忘问题，这已经成了常识。所以在描述 Agent memory 的技术挑战时，得加一条：假定 LLM 每次都能准确定位相关内容。

然而，这本质上是一个语义理解问题。以一个常见的订机票例子来说。用户平时靠窗，周五晚上北京飞上海，特意说"这次帮我选个靠过道的座位"，Agent 照办，从订单里提取出"用户最近一次选了靠过道"。第二天用户画像增量更新，Memory 很可能把长期偏好改成靠过道。下周订票没特别交代，Agent 查到最新偏好，大概率选过道。执行过程中没有任何脏数据，系统也能正常出票，问题出在语义指代、理解和更新上。把"这次"改成"以后"，这套处理就合理了。两种情况下订单、选座结果、评分可以完全相同，区别只在那句指令本身。所以问题很明显，不是"记忆存哪儿"、也不是"怎么存性能更优"，而是用户的某条指令在语义指代、理解和更新上如何影响记忆。这是语义和依赖跟踪的问题，属于算法问题，不是存储引擎的问题；也没有传统数据存储擅长的长生命周期、大容量、高性能和高可用挑战。

如果让我设计这个系统，订单加一个"本次选座要求"字段，用户表保留长期偏好，前者随订单生效，后者只在明确要求修改时更新，由 Agent 主动更新即可。关系型数据库里两个字段就能解决的事，完全没必要用向量数据库做历史记忆召回。有人说通用记忆服务能自动维护偏好，我存疑。它能从调用方拿到多少业务信息？如果只有一对写入和检索文本的接口，它凭什么知道"这次"和"以后"的区别？用户后来明确说"以前座位偏好都作废"，画像清空了，过两天离线任务从历史订单重建又算回来。站在物化视图角度重算很彻底，站在用户角度得再说一遍。依赖跟踪和失效处理可以交给数据系统，但业务含义由谁解释、怎么传给系统，这是没讨论够的地方——或者说根本不需要下层 memory 存储考虑，那是上层业务层的事。

## 而且，workload 可能更简单了

把 trace 和 memory 放在一起看，共同点是：它们对数据库的要求，比数据库社区习惯处理的场景还低。

Trace 是 append-heavy、按 run 聚合、最终一致、查询以范围扫描为主，LSM 加对象存储就是为这种负载设计的，写放大可以靠合并摊薄，读放大可以靠元数据剪枝。Memory 是读多写少、数据量级远小于 OLTP、一致性要求宽松、检索以向量或关键词为主，这是检索问题，不是存储引擎问题，向量索引、BM25、混合检索都是成熟组件。两者大部分不要求强事务、不要求跨行一致性、不要求低延迟随机写。换句话说，Agent 场景不是在数据库的短板上加码，而是在长板上做组合。

那"新问题"的判据是什么？我的看法是：它有没有改变数据模型、一致性模型或查询语义。如果只是换了数据来源、换了字段含义、换了查询负载的比例，那是应用层的创新，或者中间件（语义层）的创新，不是数据库领域的新。按这个标准，trace 和 memory 目前都还停留在"组合"层面。当然，组合也有工程价值，降成本、提效率、做成生意都合理。但工程价值、商业价值和"提出了新问题"是三件事，概念不能混淆。

## 发现新的机会，需要新的 sense

从某种程度上讲，闭门造车的思路多少有点"自嗨"。以 memory 为例：先假定 Agent 最缺检索，再拿检索指标证明解决了 Agent 的问题；从头到尾，做 Agent 的人只提供数据和写 loop，连出了什么错都是我们替他定的。

更重要的是方向选择。Agent 真正的难点在模型侧：上下文怎么组织、记忆怎么压缩、工具调用怎么规划、多轮对话怎么保持一致性。这些是算法问题，不是存储引擎问题。数据基础设施背景的人要参与，该做的是补 LLM 算法、补数据体系、补评测方法，从算法角度找结合点，而不是了解完概念和场景就拿着 LSM 和向量索引去找钉子。先有结论再找证据，用检索指标替代任务指标，做出来的东西容易只在社区内部循环，走偏的风险不小。

反过来看一个成功的案例。MiniMax 开源的 MFlashKV[4]，场景是 KVCache 存储，但在 LLM 模型侧训练过程中就能把数据预取的部分一起训进去，把"投机预取"变成"确定性预取"，从而构建计算—预取的流水线，把 I/O 开销 hide 住。类似这种设计，没有算法背景和 Infra 本身的 sense，很难提出，甚至有心无力、有想法说不出来。所以关键还是多学习，然后再思考。。。（注：这段是 2026 年 12 月新增评论）

## 参考资料

[1] Ankush Gola. [We built SmithDB, the data layer for agent observability](https://www.langchain.com/blog/introducing-smithdb). LangChain, 2026.

[2] Nelson F. Liu et al. [Lost in the Middle: How Language Models Use Long Contexts](https://aclanthology.org/2024.tacl-1.9/). Transactions of the Association for Computational Linguistics, 12, 2024, 157–173.

[3] Lewis Liu, Nishant Yadav. [Introducing STATE-Bench: A benchmark for AI agent memory](https://opensource.microsoft.com/blog/2026/05/19/introducing-state-bench-a-benchmark-for-ai-agent-memory/). Microsoft Open Source Blog, 2026.

[4] MFlashKV: LLM Model and Storage Infrastructure Co-Design for High-Performance Sparse Attention Serving.
