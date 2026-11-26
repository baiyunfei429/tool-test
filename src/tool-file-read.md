$ node src/tool-file-read.mjs

[检测到 1 个工具调用]
  [执行工具] read_file({"filePath":"./src/tool-file-read.mjs"})
  [工具调用] read_file("./src/tool-file-read.mjs") - 成功读取 2610 字节

[最终的回复]

# 代码解析：`./src/tool-file-read.mjs`

这是一个基于 **LangChain.js** 实现的 **工具调用（Function Calling / Tool Calling）** 完整示例。它让大模型具备"读取本地文件"的能力，并演示了 Agent 循环（ReAct 式的"模型→工具→模型"迭代）的核心机制。

---

## 一、整体架构

```
用户提问
   ↓
模型（绑定了 read_file 工具）
   ↓ 返回 tool_calls（不返回文本）
本地执行工具（真正读文件）
   ↓ 结果作为 ToolMessage 回填
模型再次推理
   ↓ 无 tool_calls
输出最终答案
```

---

## 二、逐段解析

### 1. 依赖导入与环境加载

```js
import "dotenv/config";
```

副作用导入，自动读取项目根目录的 `.env` 文件，把 `OPENAI_API_KEY`、`OPENAI_BASE_URL`、`MODEL_NAME` 注入 `process.env`。

```js
import fs from "node:fs/promises";
import { z } from "zod";
```

- `fs/promises`：Promise 版文件系统 API（避免回调/阻塞）
- `zod`：运行时 Schema 校验库，LangChain 用它把 JS 类型转换成模型能理解的 JSON Schema

---

### 2. 初始化模型

```js
const model = new ChatOpenAI({
  modelName: process.env.MODEL_NAME || "qwen-coder-turbo",
  apiKey: process.env.OPENAI_API_KEY,
  temperature: 0,
  configuration: { baseURL: process.env.OPENAI_BASE_URL },
});
```

| 配置项 | 作用 |
| -------- | ------ |
| `modelName` | 默认使用阿里通义千问 `qwen-coder-turbo`（代码场景优化） |
| `temperature: 0` | **关键**：温度设为 0，输出最确定、最稳定，工具调用不容易"抽风" |
| `baseURL` | 指向兼容 OpenAI 协议的第三方网关（如 DashScope 兼容模式），所以能用 `ChatOpenAI` 类调用国产模型 |

---

### 3. 定义工具（核心）

```js
const readFileTool = tool(执行函数, 配置对象);
```

`tool()` 是 LangChain 的工厂函数，接收两个参数：

**① 执行逻辑函数**

```js
async ({ filePath }) => {
  const content = await fs.readFile(filePath, "utf-8");
  console.log(`  [工具调用] read_file("${filePath}") - 成功读取 ${content.length} 字节`);
  return `文件内容:\n${content}`;
}
```

- 参数通过**解构**获取，字段名必须与 schema 一致
- 真正干活的地方：读文件 → 打印日志 → 返回字符串
- ⚠️ 返回值必须是字符串（模型只能消费文本）

**② 配置对象**

```js
{
  name: "read_file",
  description: "用此工具来读取文件内容。当用户要求读取文件、查看代码、分析文件内容时，调用此工具...",
  schema: z.object({
    filePath: z.string().describe("要读取的文件路径"),
  }),
}
```

- `name`：模型调用时的唯一标识
- `description`：**最重要的字段**——模型完全靠这段文字判断"什么时候该用这个工具"。写得越清楚，调用越准确
- `schema`：Zod 定义参数结构，`.describe()` 会被转成 JSON Schema 的 description，帮助模型正确填参

---

### 4. 绑定工具到模型

```js
const tools = [readFileTool];
const modelWithTools = model.bindTools(tools);
```

`bindTools()` 并不会执行任何工具，它只是把工具的 JSON Schema **附加到每次请求的 `tools` 字段**中，告诉模型："你有这些能力可用"。返回的是一个新对象（不可变设计），原 `model` 不受影响。

---

### 5. 构造初始消息

```js
const messages = [
  new SystemMessage(`你是一个代码助手...工作流程：1.立即调用 read_file 2.等待返回 3.分析解释`),
  new HumanMessage("请读取 ./src/tool-file-read.mjs 文件内容并解释代码"),
];
```

System Prompt 明确定义了**角色 + 工作流程 + 可用工具清单**，引导模型优先调用工具而不是凭空编造文件内容（防幻觉）。

---

### 6. Agent 循环（精髓所在）

```js
let response = await modelWithTools.invoke(messages);
messages.push(response);   // 把 AI 的回复（含 tool_calls）也存进历史

while (response.tool_calls && response.tool_calls.length > 0) {
  ...
}
```

**为什么用 `while` 而不是 `if`？**
因为模型可能**多轮**调用工具（例如：先读 A 文件 → 发现引用了 B → 再读 B 文件）。循环会一直跑到模型不再请求工具为止。

#### 循环内部三步

**Step 1 — 并发执行所有工具调用**

```js
const toolResults = await Promise.all(
  response.tool_calls.map(async (toolCall) => {
    const tool = tools.find((t) => t.name === toolCall.name);
    if (!tool) return `错误: 找不到工具 ${toolCall.name}`;
    try {
      return await tool.invoke(toolCall.args);
    } catch (error) {
      return `错误: ${error.message}`;   // 错误也返回给模型，让它自己纠正
    }
  }),
);
```

- `Promise.all` → 多个工具调用**并行执行**，提升效率
- `tools.find()` → 按名字路由到对应工具（简易版工具注册表）
- **错误不抛出而是作为字符串返回** → 模型看到"错误: ENOENT..."后可以换个路径重试，这是健壮 Agent 的关键设计

**Step 2 — 结果回填消息历史**

```js
response.tool_calls.forEach((toolCall, index) => {
  messages.push(new ToolMessage({
    content: toolResults[index],
    tool_call_id: toolCall.id,   // 必须与请求的 id 一一对应！
  }));
});
```

`tool_call_id` 是 OpenAI 协议的强制要求，用于把"结果"和"哪次调用"配对。缺失或错配会直接报 400 错误。

**Step 3 — 带着工具结果再次询问模型**

```js
response = await modelWithTools.invoke(messages);
```

此时消息序列变成：`System → Human → AI(tool_calls) → Tool(结果)`，模型基于真实文件内容生成解释。

---

### 7. 输出最终结果

```js
console.log('\n[最终的回复]');
console.log(response.content);
```

循环退出时，`response.tool_calls` 为空，说明模型给出了纯文本的最终答案。

---

## 三、消息流转示意

```
messages 数组的变化过程：

[0] SystemMessage    "你是代码助手..."
[1] HumanMessage     "请读取 xxx 并解释"
        ↓ invoke
[2] AIMessage        content: ""  tool_calls: [{name:"read_file", args:{filePath:"./src/..."}}]
        ↓ 本地执行 fs.readFile
[3] ToolMessage      content: "文件内容:\nimport ..."  tool_call_id: "call_xxx"
        ↓ invoke
[4] AIMessage        content: "这段代码实现了..."  tool_calls: undefined  ← 循环结束
```

---

## 四、设计亮点总结

| 亮点 | 说明 |
| ------ | ------ |
| ✅ **手写 Agent 循环** | 没用 `createReactAgent`，直接暴露底层机制，非常适合学习理解原理 |
| ✅ **并发执行工具** | `Promise.all` 而非串行 `for...of` |
| ✅ **错误软处理** | 异常转为文本反馈给模型，让模型自我修正 |
| ✅ **temperature=0** | 保证工具调用的确定性和可复现性 |
| ✅ **详细的日志** | 每步都打印，便于调试观察 Agent 行为 |
| ✅ **Zod 类型安全** | 参数校验 + 自动生成 JSON Schema |

---

## 五、可改进之处 ⚠️

1. **安全隐患（最重要）**：`fs.readFile(filePath)` 未做任何路径校验，模型若被诱导传入 `../../.env` 或 `/etc/passwd`，会造成**任意文件读取漏洞**。建议：

   ```js
   import path from "node:path";
   const ALLOWED_ROOT = path.resolve("./src");
   const abs = path.resolve(filePath);
   if (!abs.startsWith(ALLOWED_ROOT)) throw new Error("禁止访问该路径");
   ```

2. **大文件保护**：读取超大文件会撑爆上下文窗口，建议截断：

   ```js
   return content.length > 20000 ? content.slice(0, 20000) + "\n...(已截断)" : content;
   ```

3. **缺少循环上限**：`while` 无最大迭代次数，模型陷入死循环会无限烧 token：

   ```js
   let iterations = 0;
   while (... && iterations++ < 10) { }
   ```

4. **变量遮蔽**：循环内 `const tool = tools.find(...)` 与外层导入的 `tool` 函数同名，虽因作用域不冲突，但易混淆，建议改名 `matchedTool`。

5. **未处理流式输出**：长回复等待时间久，可改用 `modelWithTools.stream(messages)` 提升体验。

---

**一句话总结**：这段代码用最精简的方式，完整演示了 LLM 工具调用的闭环——**声明工具 → 绑定模型 → 解析 tool_calls → 本地执行 → 回填结果 → 循环直至产出答案**，是理解 AI Agent 底层原理的极佳教学范例。
