import { getSettingsFile, saveApiKey, getApiKey } from "./utils/file.utils.js"
import rl, { askHidden } from "./utils/readline.js"
import initGraph from "./ai/graph/graph.js"

async function main() {
    try {
        let settings = await getSettingsFile()
        let result = await getApiKey()

        if (!settings.apiKey) {
            const apiKey = await askHidden("Please enter your Groq API key: ")
            if (!apiKey.trim()) throw new Error("An API key is required.")
            await saveApiKey(apiKey)
            result = await getApiKey()
        }

        while (result.error?.startsWith("Invalid") || result.error === "API Key not found") {
            console.log(`API rejected: ${result.error}`)
            const apiKey = await askHidden("Please enter a valid Groq API key: ")
            if (!apiKey.trim()) throw new Error("An API key is required.")
            await saveApiKey(apiKey)
            result = await getApiKey()
        }
        if (result.error) throw new Error(result.error)

        console.log("API approved!")
        await initGraph()
    } catch (error) {
        console.error(`Startup error: ${error.message}`)
        process.exitCode = 1
    } finally {
        rl.close()
    }
}

export default main
