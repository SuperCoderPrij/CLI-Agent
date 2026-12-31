import { ChatGroq } from "@langchain/groq"
import { getStoredApiKey } from "../../utils/file.utils.js"
import {
    availableTools,
    upsertFilesTool,
    deleteFilesTool,
    readFilesTool,
    listFilesTool,
    executeCommandTool
} from "../tools/index.js"
import { ToolMessage } from "langchain"
import rl from "../../utils/readline.js"
import { getSettingsFile } from "../../utils/file.utils.js"

const toolsByName = new Map(
    availableTools.map(tool => [tool.name, tool])
)

export async function LLMNode(state) {
    const settings = await getSettingsFile()
    const model = new ChatGroq({
        model: settings.model || "openai/gpt-oss-120b",
        apiKey: (await getStoredApiKey()).apiKey
    })

    const modelWithTools = model.bindTools(availableTools)
    const stream = await modelWithTools.stream(state.messages)

    process.stdout.write("[AI]: ")
    let aiMessage = null
    for await (const chunk of stream) {
        process.stdout.write(chunk.text)
        if (!aiMessage) aiMessage = chunk
        else aiMessage = aiMessage.concat(chunk)
    }
    return {
        messages: [
            ...state.messages,
            aiMessage
        ]
    }
}

export async function ToolNode(state, config) {
    const lastMessage = state.messages[state.messages.length - 1]
    const toolCalls = lastMessage.tool_calls

    const toolResults = []

    for (const toolCall of toolCalls) {
        const tool = toolsByName.get(toolCall.name)
        if (!tool) {
            throw new Error(`Unknown tool requested: ${toolCall.name}`)
        }

        if (tool === upsertFilesTool) {
            const paths = toolCall.args.files.map(file => file.path).join(", ")
            process.stdout.write(`[Tool]: Updating/creating files ${JSON.stringify(paths)}\n`)
            const userInput = await rl.question("Do you want to proceed? (yes/no): ")
            if (!["y", "yes"].includes(userInput.trim().toLowerCase())) {
                process.stdout.write("Aborting file update.\n")
                toolResults.push(new ToolMessage({
                    content: "User aborted file update/create.",
                    name: toolCall.name,
                    tool_call_id: toolCall.id
                }))
                continue
            }
        } else if (tool === deleteFilesTool) {
            const paths = toolCall.args.files.map(file => file.path).join(", ")
            process.stdout.write(`[Tool]: Deleting files ${JSON.stringify(paths)}\n`)
            const userInput = await rl.question("Permanently delete these files? (yes/no): ")
            if (!["y", "yes"].includes(userInput.trim().toLowerCase())) {
                process.stdout.write("Aborting file deletion.\n")
                toolResults.push(new ToolMessage({
                    content: "User aborted file deletion.",
                    name: toolCall.name,
                    tool_call_id: toolCall.id
                }))
                continue
            }
        } else if (tool === executeCommandTool) {
            const command = [toolCall.args.executable, ...(toolCall.args.args || [])].join(" ")
            process.stdout.write(`[Tool]: Execute command ${JSON.stringify(command)}\n`)
            const userInput = await rl.question("Do you want to proceed? (yes/no): ")
            if (!["y", "yes"].includes(userInput.trim().toLowerCase())) {
            process.stdout.write("Aborting command execution.\n")
            toolResults.push(new ToolMessage({
                content: "User aborted command execution.",
                name: toolCall.name,
                tool_call_id: toolCall.id
            }))
            continue
            }
        } else if (tool === readFilesTool) {
            process.stdout.write(`[Tool]: Reading files ${JSON.stringify(toolCall.args.files.map(file => file.path).join(", "))}\n`)
        } else if (tool === listFilesTool) {
            process.stdout.write("[Tool]: Listing files\n")
        }

        try {
            toolResults.push(await tool.invoke({ ...toolCall, type: "tool_call" }, config))
        } catch (error) {
            toolResults.push(new ToolMessage({
                content: `Tool failed: ${error.message}`,
                name: toolCall.name,
                tool_call_id: toolCall.id
            }))
        }
    }

    return {
        messages: [
            ...state.messages,
            ...toolResults
        ]
    }
}
