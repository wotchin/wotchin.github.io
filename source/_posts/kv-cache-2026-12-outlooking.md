---
title: KVCache 存储：从“灯下黑”到多级缓存架构的工程实践与思考
short_title: 2026年末KVCache 存储讨论
description: 介绍我们在 VRAM-DRAM-SSD 三级缓存架构上的设计与思考
category: Chinese
date: 2026-12-20
updated: 2026-12-29
lang: zh-CN
tags:
  - ai-agent
  - agent-memory
  - agent-trace
  - ai-infra
  - kv-cache
---

> 本文基于 KVCache 在 LLM 推理中的实际工程问题，梳理业内主流方案（Dynamo、Mooncake、3FS 等）的取舍，总结现有方案暴露的可演进机会，并介绍我们在 VRAM-DRAM-SSD 三级缓存架构上的设计与思考。文中涉及的成本数字均为估算，已标注口径；部分内部实现细节受信息披露限制未展开。

---

## 一、TL;DR

KVCache 作为 prefill 阶段的产物，通过最大化复用与分级存储已成为业内共识。但从技术角度看，挑战主要集中在：

- **关键路径延迟**：KVCache 在数据获取关键路径上的延迟可能过高，甚至影响 TTFT；
- **分级调度与获取策略**：仍有优化空间；
- **软-硬-芯联合优化**：目前大量工作未完成；
- **量化与反量化成本、SSD 上的 data layout**：尚未看到非常好的方案。

以某大厂为例，高端存储系列硬件，通过物理聚合带宽可以做到很好的数据获取延迟，但成本居高不下，如何最大化性价比是重点。云上的 KVCache 存储形态目前仍以内存池为主，dump 到 SSD 上需要同时考虑数据亲和与磁盘磨损，云上场景与离线部署天然存在差异，最小化部署成本，研究共性问题，是落地成功关键。

当把 KV Cache 卸载（Offload）到 SSD 时，**SSD 寿命（写入放大与擦写次数）、数据获取延迟（TTFT）、缓存效率（命中率与空间利用率）** 三者之间存在制约关系，构成工程上的“不可能三角”。需要强调的是，这一权衡是在**给定成本约束下**成立的——加钱可以缓解，但不能消除物理层面的写入放大与延迟矛盾。尽可能平衡各维度、逼近帕累托最优是一件富有挑战的任务。

---

## 二、问题背景与动机

KVCache 是 LLM 在 prefill 阶段完成的产物，又在后续 Decode 的自回归阶段担任输入数据。KVCache 本身是 attention 的 K、V 矩阵，数据规模不小。以经典 full causal attention（MHA、GQA 等）为例：

```
KVCache size = 2 × n_kv_heads × n_layers × n_dims × unit_size
```

以 Llama 3 70B 为例（虽然已经很老，但业界至今仍以其作为主要 baseline），在 BF16/FP16 精度下，其配置为 **64 个 query heads、8 个 KV heads（GQA）、80 层、head dim 128**。单个 token 的 KVCache 大小为：

```
2 × 8 × 80 × 128 × 2 Bytes = 327,680 Bytes = 320 KiB
```

注意这里的 `8` 是 **KV heads 数**（GQA 下 KV 头数远少于 query 头数），不是总注意力头数。在 32K 长上下文下：

```
32K × 320 KiB = 10 GiB
```

这还只是 70B 模型。其参数规模 70B，BF16 精度下显存占用为 `70B × 2 Bytes = 140 GiB`。当时主流显卡如 H100 的显存为 80GB HBM3，**仅权重就需两张 H100**，加上 KVCache 和运行时激活开销，实际部署通常需要更多卡。留给 KVCache 驻留 HBM 的空间本身已经很小，必须依赖推理框架将 KVCache 换出（swap out）到 DRAM，再在合适的时候走 PCIe 传回。

从上面的粗算已经能看到 KVCache 缓存的必要性。为了扩大 KVCache 存储池，最合适的存储介质是 NVMe：相比 DRAM，空间更大、更廉价，可以实现 PB 级缓存（MaaS 服务只多不少），而 DRAM 受限于单机容量，做成 PB 级成本过高。

与此同时，类似操作系统虚拟页的 paged attention 思路虽然可以把 KVCache 缓存粒度变细、进一步节省 HBM 空间，但其数据密度（一般是 16 个 token）并不适合磁盘上的存储布局，二者场景不同、挑战不同。磁盘强调在**一次 IOPS 上尽可能多地获取数据**：一方面减少数据获取次数、提高 SSD 使用寿命（一般都是 QLC），另一方面减少随机扫描开销、帮助提高 I/O 使用效率、减少延迟。但 I/O 合并过程中会伴随**读放大效应**，进一步带来网络 I/O 和磁盘 I/O 的访问效率问题。如果直接从 SSD 召回数据而没有采用 latency hiding 技术，TTFT 可能出现 spike，甚至出现 P50 级别的劣化。

综上，采用 **DRAM 作为温层、SSD 作为冷层，基于 VRAM-DRAM-SSD 的多级缓存架构** 就成为必选项。理想架构形态已初步显形。

> 如果对上述背景和相关概念不熟悉，建议先与 LLM 讨论几轮。篇幅所限，后文不展开单独讲技术概念。

---

## 三、他山之石：业内方案

KVCache 在 LLM 推理上的重要性不言而喻。业内主要有几个典型方案参考性较强：Nvidia Dynamo、Kimi 的 Mooncake、DeepSeek 的 3FS。此外还有不少闭源云上实现，包括华为云的 EMS、华为数据存储的 UMS、SGLang 的 HiCache、阿里的 KVCacheStore 以及字节跳动的 EIC 等。这些项目具体实现和细节相差很大，此处聚合讨论，不逐一展开。

### 3.1 Nvidia Dynamo

Dynamo 并非聚焦于多级存储与 KVCache 缓存本身，但它把整个推理引擎和底层存储基础设施整合成一套解决方案，因此适合单独分析。

从顶层到底层，其核心组件在 KVCache 生命周期中的角色如下：

- **Router**：根据 KVCache 缓存亲和性与对应计算节点的 workload 情况做路由；
- **Disaggregated Serving**：即 PD 分离。据公开资料，其 PD 角色支持动态切换；
- **Data Transfer Engine**：P 节点向 D 节点同步 KVCache 数据的引擎，强调低 latency，充分利用了 Nvidia 自家的 NIXL；
- **Grove**：负责管理 nodes、记录拓扑信息，是实现 scaling 的关键；
- **KVBlock Manager**：实现 KVCache 的 offloading，既可以 dump 到本地存储，也可以 dump 到远程存储。对云上存储架构熟悉的人会把它定位为 G3.5 层，它可以对接 Mooncake 实现数据 offloading。

个人认为，Dynamo 是业内开源推理解决方案中最具代表性也最精巧的系统之一。例如它实现了指数衰减机制（decay）——研究深入的同学会知道，这本质上是一个 token-based 的 estimator。通过 Dynamo 架构，可以看到整个 KVCache 在 prefill 到 decode 阶段的全生命周期如何流动。至于 continuous batching、speculative decoding 等能力，不在本文讨论范围。

Nvidia 自测表明，用其自家推理引擎 TensorRT-LLM 可实现 **5x 的 TTFT 提速**。同时，整套生态支持灵活调整 KV 缓存块大小：TensorRT-LLM 可对 KV 缓存内存块进行细粒度控制，将块分割成 64 到 2 个 token 之间的较小块，优化已分配内存的使用、提高复用率并改善 TTFT。

这个实验给我们的启示是：**block size 可以做成 runtime 阶段动态调整的变量，而不是不可更新的 constant**。如果针对 workload 动态调整 block size，应还有进一步性能提升空间——我估计幅度不大，大概在 10% 左右的 TTFT 优化。

既然是缓存系统，必然涉及换出与淘汰算法。传统 LRU/LFU 在这里不适用，因为要考虑 prefix 的“**前缀闭包**”问题。Dynamo 的设计是：

> 随着时间推移，跟踪源块（分支）使用情况的计数器可能因依赖节点（叶子）的重复使用而过时。移除源块需要移除所有依赖块，这将需要为新用户提示重新计算 KV 缓存，从而增加 TTFT。为此，TensorRT-LLM 包含智能驱逐算法，追踪源节点中的依赖节点，并首先驱逐依赖节点，即使这些节点具有较新的重复使用计数器。这可以确保更高效的内存管理，同时防止不必要的依赖块驱逐。

### 3.2 Mooncake

论文地址：https://arxiv.org/abs/2407.00079

Mooncake 是里程碑式项目：首次由基础模型厂商（Kimi）系统性地把 KVCache 存储引擎管理起来，并结合 PD 分离等架构，实现了一个具有工程应用价值、在工业场景高度打磨过的基础设施。学术影响力也很大，论文获 FAST 2025 best paper。

不过，笔者研究源代码后发现，即便在开源迭代至今，其开源实现与论文原始方案仍有一些差距，论文中一些先进想法并未在项目中完全落地。

Mooncake 对自身贡献的描述是：

> It features a KVCache-centric disaggregated architecture that separates the prefill and decoding clusters. It also leverages the underutilized CPU, DRAM, and SSD resources of the GPU cluster to implement a disaggregated cache of KVCache.

即采用 PD 分离架构让双方负载更稳定（其实单节点 chunked prefill 也还 OK，如果资源不够的话）；其次，把自身定位为 KVCache-centric 的推理解决方案。

架构上比较简单：构建几个池，通过 RDMA 实现 data transfer，VRAM 数据卸载到 DRAM，逻辑上 DRAM 池的数据也有 replica——目的不是传统容灾，而是“**聚合带宽**”与“**消除热点**”。

早期 Mooncake 是跨节点的分布式 DRAM 内存池 + 本地 NVMe SSD 磁盘池。随着长上下文（128K 到 1M+）和 Agent 多轮工具调用场景普及，纯 DRAM 池面临容量瓶颈和成本压力。在 Mooncake Store 后续开源迭代（2025–2026）中，存储池形态显著升级：引入精细的 VRAM → DRAM → SSD 分层调度，不再简单按 LRU 淘汰，而是识别缓存语义。最新架构甚至打破了“必须先写 DRAM 再刷盘”的严格层级，允许将主机 DRAM 和本地 NVMe SSD 视为对等存储介质，大模型可以把一次性写入的 KVCache 绕过 DRAM 直接落盘到高速 NVMe SSD，进一步省去内存拷贝开销。

**我对这个想法有不同意见。** 没有必要为了节省内存拷贝开销让 HBM 直接 dump 到 SSD。虽然这个过程可以节省一次 DMA 和一次 PCIe 数据传输，但系统的复杂性和多级存储架构的职责分工被打破了，价值也不明显：这个 copy 开销可以通过 io_uring 等机制异步刷到磁盘，而且在 DRAM 中可以通过闲置 CPU 资源做很多异步整合操作。至少在我的设计上，仍坚持严格的 DRAM 到 SSD，HBM 不直接 dump 到 SSD。

同时，在绝大多数生产级推理集群中，坚持严格的 HBM → DRAM → SSD 分层架构，比强行做 HBM → SSD 直通（GDS）更具工程性价比和稳定性。通过 PCIe Gen5 / NVLink-C2C 将数据从 HBM 拷贝到主机 DRAM，单卡带宽通常在 64 GB/s – 450 GB/s；而单块企业级 NVMe SSD 的持续写入带宽只有 3 GB/s – 7 GB/s。先瞬间 dump 到 DRAM，可以在几毫秒内释放 HBM，随后由后台线程慢慢异步刷盘（Flush）到 SSD，完全不会阻塞 GPU 计算流水线。

需要正面回应一个质疑：**DRAM 容量不够时怎么办？** 关键在于，DRAM 作为 staging 层只需保留**在途数据**（正在换出、正在预取、正在被消费的 block），其容量需求远小于全量缓存池。因此“严格分层”并不等于“DRAM 必须装下所有热数据”——冷数据本就在 SSD，DRAM 只做热层和缓冲。这一点让严格分层在容量上同样可行。

### 3.3 DeepSeek 3FS

DeepSeek 早期发布了 3FS，核心技术是“**带宽聚合**”。虽然他们也宣称在内部通过 3FS 缓存 KVCache 数据，但我认为这应是冷存部分，中间仍有一层温存。3FS 更适合训练过程的权重 checkpoint 场景：写多读少、强调高带宽写入、要求大数据量的快速 latency，带宽聚合效果显著。

但对于 KVCache 这种数据规模，如果切分下来，文件可能并没有那么大。以切分成 3 个 chunk 为例，理论上可借助并行读摊薄单文件延迟，但**元数据查询和 IOPS 放大可能抵消收益**——客户端查询元数据等 overhead 相对固定，在本来就不大的 latency 上价值不显著，且 IOPS 可能放大很多，如果没配合设计良好的磁盘 data layout 方案的话。

DeepSeek 用 3FS 存 KVCache，核心看重的是**跨全集群任意节点的全局共享能力**，以及它比重新做一次 Prefill 算力便宜得多（成本仅约重算的 1/10）。其使用方式比较简单，直接 mount 即可，适合作为一些 memory pool 的底层存储系统。例如 Mooncake 的一种方案就是拿它作为底层持久化存储层。

### 3.4 其他方案

篇幅所限，FlexKV、PolarKV、字节 EIC 等不展开。简单提几个：

**阿里的 Tair-KVCache**：一整套解决方案，据说用到了阿里百炼上。很多设计来自 DB 团队，大量元数据管理部分完全修改自 Tair。在我看来，元数据管理部分太重、锁实现太重。KVCache 具备重算特性，**假阴性（谎报没有）可容忍，甚至很多场景下要主动提交假阴性结果；但假阳性（误报有）不可接受**。这里明显带有浓厚的 DB 内核（而且还是KV数据库...）视角。

**华为线下 A800/M800 架构**：从全闪硬件角度看几乎没有缺点，实现了硬件级带宽聚合和对上层屏蔽的 KV 语义，设计上没有明显缺陷，很适合 KVCache 场景。但最大问题是**贵**，预算不够可能没人会买。据我估算，在长上下文高复用场景下，其单次读取 KVCache 的存储综合成本约为纯 NPU 重算成本的 10%～20%（大概率在以 约 1/5 为主）——**该估算口径为含网络与存储摊销、假设高复用率，未计低复用场景**；如果复用率不足，存储成本反而会高于重算，不如业内通过普通 SSD 做到的 1/10 成本有优势。

---

## 四、现有方案暴露的可演进机会

### 4.1 硬件与经济性没有平衡好（Cost & ROI）

- **性价比拐点模糊（TCO 不 OK）**：专用外置存储硬件（如 DPU 存储框）购置与网络改造成本高昂，在短上下文或低复用率场景下，不仅节省不了算力，反而引入额外网络与盘耗开销。
- **动态决策缺失（重算 vs. 取缓存的边界）**：业界多数方案默认“有缓存就读”，缺乏基于实时队列深度、前缀长度、存储拥塞度的动态路由判断——很多时候“直接重算（Recompute）”比“跨节点/读冷盘拉取 KVCache”的 TTFT 更低、成本更小。

### 4.2 算力与 IO 协同（Compute-IO Overlap）

- **关键路径未完全掩盖**：缓存检索、跨层搬运（SSD → DRAM → HBM）仍直接暴露在推理请求阻塞路径上，导致长尾延迟（P99 TTFT）剧烈抖动。
- **异步流水线与确定性预取不足**：缺乏与推理调度器（Scheduler）深度绑定的确定性预取（Deterministic Prefetching）。当请求还在排队队列（Waiting Queue）中时，本应提前触发后台异步加载，但现有方案多为“调度到了才触发同步拉取”。
- **异构算力潜能未榨干（Kernel 级协同缺失）**：数据的量化/反量化（FP8/INT4 压缩传输）、离散 Page 的聚散（Gather/Scatter）以及层间掩盖（Layer-wise Overlap），完全可以通过定制 CUDA / Ascend C Kernel 在单次算子执行中顺带完成，而非依赖低效的 CPU 搬运或多次独立内存拷贝。

### 4.3 存储引擎底层设计（Storage Engine）

- **磁盘布局粗糙导致 IO 放大**：直接沿用通用文件系统的目录树或小文件映射，缺乏面向 KVCache 生命周期的专用 Append-Only Log / Slab 物理布局，导致严重的小块随机写、读放大以及闪存擦写寿命（DWPD）急剧恶化。（当然，短期内效果可能很好，毕竟 SSD 损坏周期得几年，短期收益肉眼可见。）

### 4.4 全局系统优化与组织壁垒（System & Mindset）

- **多级缓存缺乏全局“帕累托最优”调度**：HBM ↔ DRAM ↔ SSD 的换入换出策略、数据亲和性路由（Cache-Aware Routing）、热点多副本分裂与磁盘磨损均衡仍是割裂的局部规则，尚未形成全局联合优化。
- **“存储人”与“算法人”的认知鸿沟**：传统存储团队过度追求强一致性、通用 POSIX 语义与极端硬件指标；算法/推理框架团队又往往将存储视为黑盒（只调 get/put），不懂 PCIe 拓扑、写放大与网络拥塞，导致端到端设计出现结构性失配。

### 4.5 语义感知缺失（Semantic Blindness）导致缓存污染

现有存储层把所有 KVCache Block 一视同仁（纯按 LRU/LFU 淘汰）。但实际上，System Prompt、长文档知识库、Agent 工具定义具备极高的跨请求复用价值——量级上可能跨请求复用 10³–10⁵ 次；而单次网页抓取结果、临时推理草稿（CoT 中间过程）几乎是一次性的，复用 1 次。缺乏上层语义标签透传，会导致大量一次性垃圾数据把高价值缓存挤出 DRAM/SSD，引发严重的“缓存污染”。

### 4.6 前缀树碎片化与元数据检索膨胀（Metadata & Prefix Fragmentation）

随着 Agent 多轮交互与树状思维链（Tree-of-Thought）普及，KVCache 呈现复杂的树状分叉结构。当集群规模扩大到千万级、亿级 Block 时，全局前缀匹配（Radix Tree / Hash Index）的内存占用与锁竞争会急剧恶化，甚至出现“查索引的耗时比读内存还长”的尴尬局面。

---

## 五、我们的设计和实现

在团队的工作过程中，我们通过跨团队摸索，结合在 AI + data infra 领域的积累，提出 **VRAM-DRAM-SSD 三级缓存架构**。

由于我们原先在多级统一存储引擎上已有比较深厚的技术积累，面对 LLM 推理场景，只要深入补习 LLM 系统性知识，其实能发现很多 Infra 侧的机会点。恰好我之前一直在从事相关领域的架构与研发，在此背景下有一些积累，激发了一些想法。篇幅所限和信息披露原则，具体技术细节不展开，主要挑几个关键点描述。

### 5.1 数据分发和路由

参考 Dynamo 的实现就可以达到较好效果。难点在于元数据的统一管理和高并发下的变更，特别是高并发推理场景下产生的热点问题如何处理。我们有一些解决方案，大体思路是**打薄元数据**，提炼关键元数据信息。具体来说，以 1–5 PiB 级数据量为例，全局元数据描述可以做到 10 GiB 以内，这样只需一台单机服务器就可以 service；同时采用一主多备策略实现 HA，并实现读写分离，缓解负载压力。

### 5.2 数据获取路径的建模

这块有参考案例，可参考 Mooncake 社区我提出的实现思路：

- https://github.com/kvcache-ai/Mooncake/issues/5937
- https://github.com/kvcache-ai/Mooncake/pull/6694

本质上类似数据库的 cost model 策略进行建模，但原始系数需要通过离线和在线机制更新。

### 5.3 DRAM 池化

采用 RDMA 的设计和实现，控制面（目前还是TCP，可以演变为双边RDMA）和数据面分离，对于国产硬件环境下，可以演进为 URMA 实现（UB）。

### 5.4 SSD 池化

这块与传统分布式文件系统实现不太一样。如果硬件条件允许，可以采用 NVMe-oF；如果不允许，可以采用类似 GFS 的分布式数据存储实现方式，但要注意元数据描述设计，以及 segment 设计上要关注 LLM 的 attention 亲和。如果了解过这块，可以看相关论文，理解面向 attention layer-wise 的确定性数据预取策略——这需要大改底层 GFS 的 data layout，增量机会很多。不过，这层不好做，除了问题容易coredump, 甚至数据不一致，而且很难定位。。。

### 5.5 数据布局

同上，这块要与分布式文件系统联合设计，同时考虑语义。**layer-wise data layout 对 full attention 非常合适**，因为它可以实现确定性预取。这也是我不是很喜欢 Mooncake 直接下刷 HBM 到 SSD 的原因之一：它占用了宝贵的 SSD 磁盘带宽，而宝贵的 SSD 磁盘带宽在我看来应该留给 pre-fetching，即数据读取上。

### 5.6 核心机制：统一虚拟地址页表

为了避免每次调度都让 CPU 算地址、拼数组，我们在 GPU 显存中维护一张**统一虚拟地址页表（Unified Page Table）**——直接把物理指针（或统一基址偏移）塞进页表，让 Kernel 内部连 if/else 分支判断来源都不需要：

- **HBM 正式 KV Pool 与 GDS Staging Buffer 在初始化时分配在同一个虚拟地址空间**（或者统一相对于 `base_ptr` 计算偏移）；
- CPU 只需要在触发 GDS 异步读取时，把对应的 offset 填入这张扁平化数组，后续所有计算与后台归档完全由 GPU 异步接管；
- 与 FlashAttention 的主循环配合到一起，效果非常好（数据就不放了）。

这一机制解决了三个问题：**消除 CPU 拼地址开销、消除 Kernel 内来源分支判断、支持异步归档与计算 overlap**。它是我们方案与 Mooncake/Dynamo 在数据获取路径上的本质差异之一——后者仍需在调度侧做地址拼接和来源判断。

### 5.7 Ascend 亲和性

GDS 技术在这里如果联合 data layout 有非常大的想象空间。如果数据读放大不是特别大，完全可以采用 GDS（昇腾也有类似机制）将 SSD 数据 segment 直接获取到 HBM 中，再通过 Kernel 实现数据在 HBM 中的 re-layout，这样可以避免走一跳。

### 5.8 留给读者的思考

端到端设计远不止于此，还包含很多细节，例如：KVCache 语义什么时候需要使用锁的语义、是否主动报假阴性、全局索引如何设计、淘汰过程的“前缀闭包”如何保证、如何实现不同层级之间的 admission control、元数据更新如何做到不冲突（即便采用 CAS，如何避免元数据更新过程中的 ABA 问题）。**KVCache 可以谎报（假阴性），但是不能误报（假阳性）**，否则推理过程将出现问题且无法定位。这些系统性问题我们目前都已实现并有比较可靠的方案，但也不能认为是最优实现，欢迎一起讨论。

---

## 六、下一步突破的关键

前不久，MiniMax M4 发布的同时发布了 **MFlashKV**，对我们启发较大。它比较系统地实现了 **infra-model 的联合设计**：为了把 data access 的 latency 隐藏住，采用确定性预取，且这个过程是在基础模型训练阶段就完成的。

在此之前，我尝试过“投机预取”（speculative prefetching），但感觉不 work，又容易把网络带宽打满，得不偿失，一度以为是自己搞错了。MFlashKV 的结论帮我更正了判断：**在缺乏模型侧确定性信号时，投机预取容易打满带宽且收益不稳定；确定性预取需要 infra-model 联合设计**。因此，这种 infra-model 联合设计和实现未来肯定非常有潜力。

另外，**软硬芯协同设计和实现目前还不够**。例如，DPU 一直处于“干瞪眼”状态，并未充分在整条链路中发挥作用。网络墙是一堵非常厚的墙，DPU 在 KVCache 协同上应有较多发力空间。但我个人认为，**依靠 DPU 里的 ARM 核搞计算卸载不靠谱**——ARM 核算力与内存带宽和 GPU/NPU 差距大，且卸载路径引入额外拷贝与同步。或许可以做一些初级加工和简单过滤，结合 segment 的 header 协同设计。

为了减少 KVCache 本身尺寸，量化与反量化是一套策略，可帮助减少磁盘和网络上的数据成本。但压低的通信墙能否弥补回计算成本？我感觉可以，但需要**分阶段看**：**decode 阶段是 memory-bound，量化收益最直接**；**prefill 阶段是 compute-bound，反量化开销可能被算力掩盖**，但量化本身的精度损失和 kernel 融合复杂度是另一回事。按 roofline 看，prefill 阶段应该能到横线位置，量化本身也是计算密集型，算力相比存储的增长曲线又是陡峭的，未来“以算代存”应该 work。

**KVCache 作为一种新数据模态的可能**：以 CacheBlend 为例，它可以实现同一个模型的不同 token series 在不同位置上的复用，虽然是近似修正，但在 flash 模型的场景下完全可以使用。甚至进一步，类似 cache-to-cache 这种思路，实现跨模型的 KVCache 复用，并将其作为一种可持久化的数据资产保存起来，那么数据库团队的想象空间就更大了。

**其他**：类似非对称加密思路，未来是否可以构建带非对称加密信息的 LLM 推理？如果真能做到，就可以利用闲置空闲算力、边缘算力，实现 KVCache prefill 的联邦化，叠加持久化，形成变革奇点。但这块有点遥远，目前看感觉是科幻，再讨论下去容易发展为民科。

---

## 七、总结

KVCache 作为 LLM 推理过程的核心产物，当整套 LLM Infra 侧还在卷各种 kernel、算子实现的时候，KVCache 已经成为一种“灯下黑”的状态。这块对 AI Infra 从业者的要求，我认为要远超过写算子：即便 CUDA 到 CANN、Triton 到 tile-lang，要解决的问题都是类似的，知识体系的宽度并没有变；但 KVCache 牵引的不仅是一套存储引擎，还涉及软硬芯协同、模型系统设计、推理引擎魔改、网络、分布式、元数据管理等一系列技术栈，相比之下更加繁复。另外，即便最近类似 "LastKV" 这种论文号称解决了KVCache存储容量的瓶颈，先不说是否解决了，就算是类似Mamba这种非transformer架构，也还是有 state 要持久化，随着未来上下文窗口进一步变大，长程任务进一步能力增强，需要缓存的”状态“规模一定是持续扩大的，只要还有状态，就需要缓存，就有 infra 生存的机会。

---

## 附：参考链接

- Mooncake 论文：https://arxiv.org/abs/2407.00079
- Mooncake 数据获取路径建模讨论：https://github.com/kvcache-ai/Mooncake/issues/5937
- Mooncake 相关 PR：https://github.com/kvcache-ai/Mooncake/pull/6694
- MFlashKV（MiniMax M4 同期发布，建议补充论文/官方链接）
- CacheBlend（建议补充论文链接）
- Nvidia Dynamo（建议补充官方文档/版本链接）
- DeepSeek 3FS（建议补充官方仓库链接）