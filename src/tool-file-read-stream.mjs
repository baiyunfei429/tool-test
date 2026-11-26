import "dotenv/config";
import { ChatOpenAI } from "@langchain/openai";
import { tool } from "@langchain/core/tools";
import {
  HumanMessage,
  SystemMessage,
  ToolMessage,
} from "@langchain/core/messages";
import { concat } from "@langchain/core/utils/stream";
import fs from "node:fs/promises";
import { z } from "zod";

const model = new ChatOpenAI({
  modelName: process.env.MODEL_NAME || "qwen-coder-turbo",
  apiKey: process.env.OPENAI_API_KEY,
  temperature: 0,
  configuration: {
    baseURL: process.env.OPENAI_BASE_URL,
  },
});

// tool() 函数接收两个参数：第一个是工具的执行逻辑函数，第二个是工具的配置对象。
const readFileTool = tool(
  // 1. 执行逻辑函数：定义工具被调用时实际做什么
  async ({ filePath }) => {
    const content = await fs.readFile(filePath, "utf-8");
    console.log(
      `  [工具调用] read_file("${filePath}") - 成功读取 ${content.length} 字节`,
    );
    return `文件内容:\n${content}`;
  },
  // 2. 配置对象：定义工具的名称、描述和输入模式
  {
    name: "read_file", // 工具的唯一名称，模型调用时依赖此名称
    // 告诉模型这个工具是干什么的，极其重要
    description:
      "用此工具来读取文件内容。当用户要求读取文件、查看代码、分析文件内容时，调用此工具。输入文件路径（可以是相对路径或绝对路径）。",
    schema: z.object({
      // 使用 Zod 定义输入参数的结构
      filePath: z.string().describe("要读取的文件路径"), // .describe() 帮助模型理解参数含义
    }),
  },
);
const tools = [readFileTool];

const modelWithTools = model.bindTools(tools);

const messages = [
  new SystemMessage(`你是一个代码助手，可以使用工具读取文件并解释代码。
        工作流程：
        1. 用户要求读取文件时，立即调用 read_file 工具
        2. 等待工具返回文件内容
        3. 基于文件内容进行分析和解释

        可用工具：
        - read_file: 读取文件内容（使用此工具来获取文件内容）
    `),
  new HumanMessage("请读取 ./src/hello-langchain.mjs 文件内容并解释代码"),
];

// ========== 方案二：全程 stream，用 concat 聚合判断 ==========

let messagesDone = false;
let round = 0;

while (!messagesDone) {
  round++;
  console.log(`\n========== 第 ${round} 轮模型调用（流式） ==========`);

  const stream = await modelWithTools.stream(messages);

  let gathered; // 累积合并后的完整消息
  let printedText = ""; // 本轮已实时打印的文本

  // 1. 迭代接收数据块，实时打印文本内容
  for await (const chunk of stream) {
    // 累积合并（文本 + tool_call_chunks 都会正确拼接）
    gathered = gathered !== undefined ? concat(gathered, chunk) : chunk;

    // 实时打印文本（工具调用轮次的 content 一般为空，不会误打印）
    if (chunk.content) {
      printedText += chunk.content;
      process.stdout.write(chunk.content);
    }
  }

  // 2. 把本轮 assistant 完整消息加入历史（含完整 tool_calls，供 ToolMessage 关联）
  messages.push(gathered);

  // 3. 判断本轮是否有工具调用
  if (gathered.tool_calls && gathered.tool_calls.length > 0) {
    // 有工具调用：若前面打印过文本，先换行，避免和工具日志混在一起
    if (printedText) process.stdout.write("\n");

    console.log(`\n[检测到 ${gathered.tool_calls.length} 个工具调用]`);

    // 执行所有工具调用
    const toolResults = await Promise.all(
      gathered.tool_calls.map(async (toolCall) => {
        const matchedTool = tools.find((t) => t.name === toolCall.name);
        if (!matchedTool) {
          return `错误: 找不到工具 ${toolCall.name}`;
        }

        console.log(
          `  [执行工具] ${toolCall.name}(${JSON.stringify(toolCall.args)})`,
        );
        try {
          return await matchedTool.invoke(toolCall.args);
        } catch (error) {
          return `错误: ${error.message}`;
        }
      }),
    );

    // 将工具结果添加到消息历史
    gathered.tool_calls.forEach((toolCall, index) => {
      messages.push(
        new ToolMessage({
          content: toolResults[index],
          tool_call_id: toolCall.id,
        }),
      );
    });

    // 继续下一轮（继续调用模型，让模型基于工具结果生成回复）
  } else {
    // 没有工具调用 → 这就是最终回复，已经实时打印完毕
    console.log("\n\n[最终回复流式输出结束]");
    messagesDone = true;
  }
}