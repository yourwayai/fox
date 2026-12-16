# 异步流式上下文管理与边缘安全实践（9.4 用户验证测试样本）

> **用途说明**：本文档专为 Fox 规划书 9.4 节真实阅读测试设计，涵盖技术概念、数学推导、架构图、代码片段与外链图片防信标示例，建议用户在浏览器或桌面端直接打开本文件完成 Task 2～Task 5。

---

## 1. 为什么伴读场景不能简单做“全文截断”？

在长文档阅读工具中，最常见的隐蔽缺陷是**静默截断（Silent Truncation）**：当用户向大语言模型提问时，程序默默截取前 4000 个 Token 或只保留最后一段话，却依然在界面上展示“已基于全文回答”。这会导致模型对后半部分的关键前提产生**幻觉推断**。

Fox 采用显式分段预算策略：
- **模式 A（选区上下文）**：优先锁定读者划选原文及所属三级标题下的邻近段落。
- **模式 B（当前视口 / 全文）**：当全文 Token 估算超过模型预算 $B_{\max}$ 时，主动切换至阅读视口附近章节，并在发送预览面板透明标注实际发送边界。

---

## 2. Token 预算分配的简化模型

假设单次请求的可用上下文预算为 $B_{\max}$，其中系统指令占用 $T_{\text{sys}}$，待发送的文档或选区片段占用 $T_{\text{ctx}}$，历史追问记录占用 $T_{\text{hist}}$，并为模型生成保留输出余量 $T_{\text{reserve}}$。则有效约束条件为：

$$T_{\text{sys}} + T_{\text{ctx}} + T_{\text{hist}} + T_{\text{reserve}} \le B_{\max}$$

当出现超预算风险时，裁剪优先级遵循：

$$\text{保留当前问题与选区} > \text{裁剪早期历史对话} > \text{缩小非选区背景段落}$$

---

## 3. 请求直连与安全闸门流程

```mermaid
flowchart TD
    A["读者划选段落并触发伴读指令"] --> B["本地组装 Prompt 与估算 Token"]
    B --> C{"是否首次向该域名发送?"}
    C -->|是| D["弹出域名安全确认窗"]
    C -->|否| E["浏览器/Tauri 原生直连模型端点"]
    D -->|确认| E
    D -->|取消| F["保留草稿，中止外发"]
    E --> G["流式渲染回答，右栏阅读位置不变"]
```

---

## 4. SSE 流式解析与错误分类示例

下面是一段刻意包含边界隐患的 TypeScript 伪代码，可尝试选中它点击 **「审查」** 或 **「修改建议」** 测试 AI 伴读与 Diff Patch 功能：

```typescript
export async function readChatStream(url: string, apiKey: string, body: unknown) {
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify(body),
  });

  // 隐患：未区分 401/429/5xx 状态码，也未传入 AbortSignal 支持用户中途停止
  const text = await res.text();
  return text.split('\n').filter(Boolean);
}
```

---

## 5. 外链图片防信标测试（可观察拦截占位卡片）

如果文档中嵌入了来自未知外部服务器的图片链接，在只读沙箱下默认**不会自动发起请求**，以防止阅读行为与 IP 地址通过图片信标（Image Beacon）泄露：

![外部追踪像素示例（应默认被 Fox 拦截）](https://example.com/beacon-check-demo.png)

> **测试提示**：打开上方被拦截的卡片后，你可以尝试点击「加载此图」或「信任域名」，并观察设置面板「外观与隐私 → 受信任的外链图片域名」是否同步更新。
