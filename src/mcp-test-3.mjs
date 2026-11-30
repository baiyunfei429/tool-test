import 'dotenv/config';
import { MultiServerMCPClient } from '@langchain/mcp-adapters';
import { ChatOpenAI } from '@langchain/openai';
import chalk from 'chalk';
import { HumanMessage, ToolMessage } from '@langchain/core/messages';

const model = new ChatOpenAI({
  modelName: process.env.MODEL_NAME,
  apiKey: process.env.OPENAI_API_KEY,
  configuration: {
    baseURL: process.env.OPENAI_BASE_URL,
  },
});

// ---------- 限流状态 ----------
let lastCallFinished = 0;
const MIN_INTERVAL_MS = 350;

const mcpClient = new MultiServerMCPClient({
  mcpServers: {
    'my-mcp-server': {
      command: 'node',
      args: [
        '/Users/zhaihonglian/baiyunfei/white/tool-test/src/my-mcp-server.mjs',
      ],
    },
    'amap-maps-streamableHTTP': {
      url: 'https://mcp.amap.com/mcp?key=' + process.env.AMAP_MAPS_API_KEY,
    },
    "filesystem": {
      "command": "npx",
      "args": [
        "-y",
        "@modelcontextprotocol/server-filesystem",
        ...(process.env.ALLOWED_PATHS.split(',') || '')
      ]
    },
    "chrome-devtools": {
      "command": "npx",
      "args": [
        "-y",
        "chrome-devtools-mcp@latest"
      ]
    }
  },
  // 2.x 版本的钩子，在工具调用前触发
  beforeToolCall: async ({ serverName, name, args }) => {
    // 只对高德服务器限流
    if (serverName !== 'amap-maps-streamableHTTP') {
      return; // 不返回任何内容，保持原始调用
    }
    const now = Date.now();
    const waitTime = Math.max(0, MIN_INTERVAL_MS - (now - lastCallFinished));
    if (waitTime > 0) {
      console.log(chalk.gray(`⏱️  限流等待 ${waitTime}ms (${name})`));
      await new Promise((resolve) => setTimeout(resolve, waitTime));
    }
    lastCallFinished = Date.now();
    // 不返回修改，继续原始调用
  },
});

// 直接获取工具，不再传入拦截器参数
const tools = await mcpClient.getTools();
const modelWithTools = model.bindTools(tools);

async function runAgentWithTools(query, maxIterations = 30) {
  const messages = [new HumanMessage(query)];

  for (let i = 0; i < maxIterations; i++) {
    console.log(chalk.bgGreen(`⏳ 正在等待 AI 思考...`));
    const response = await modelWithTools.invoke(messages);
    messages.push(response);

    if (!response.tool_calls || response.tool_calls.length === 0) {
      console.log(`\n✨ AI 最终回复:\n${response.content}\n`);
      return response.content;
    }

    console.log(chalk.bgBlue(`🔍 检测到 ${response.tool_calls.length} 个工具调用`));
    console.log(
      chalk.bgBlue(`🔍 工具调用: ${response.tool_calls.map((t) => t.name).join(', ')}`)
    );

    for (const toolCall of response.tool_calls) {
      const foundTool = tools.find((t) => t.name === toolCall.name);
      if (foundTool) {
        const toolResult = await foundTool.invoke(toolCall.args);
        // 确保 content 是字符串类型
        let contentStr;
        if (typeof toolResult === 'string') {
          contentStr = toolResult;
        } else if (toolResult && toolResult.text) {
          // 如果返回对象有 text 字段，优先使用
          contentStr = toolResult.text;
        }

        messages.push(new ToolMessage({
          content: contentStr,
          tool_call_id: toolCall.id,
        }));
        // messages.push(
        //   new ToolMessage({
        //     content: toolResult,
        //     tool_call_id: toolCall.id,
        //   })
        // );
      }
    }
  }

  return messages[messages.length - 1].content;
}

// await runAgentWithTools('北京南站附近的酒店，以及去的路线');
// await runAgentWithTools("北京南站附近的6个酒店，以及去的路线，路线规划生成文档保存到 /Users/zhaihonglian/Desktop/bai 的一个 md 文件");
await runAgentWithTools("北京南站附近的酒店，最近的 3 个酒店，拿到酒店图片，打开浏览器，展示每个酒店的图片，每个 tab 一个 url 展示，并且在把那个页面标题改为酒店名");

await mcpClient.close();