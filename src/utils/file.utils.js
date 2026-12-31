import fs from "fs/promises"
import { CONFIG_DIR } from "./constant.js"
import path from "path"
import axios from "axios"
import crypto from "node:crypto"

async function atomicWriteJson(settingsFilePath, value) {
    const temporaryPath = `${settingsFilePath}.${process.pid}.${crypto.randomUUID()}.tmp`
    try {
        await fs.writeFile(temporaryPath, JSON.stringify(value, null, 2), { mode: 0o600 })
        await fs.rename(temporaryPath, settingsFilePath)
    } catch (error) {
        await fs.unlink(temporaryPath).catch(() => {})
        throw error
    }
}

export async function getSettingsFile() {
    await fs.mkdir(CONFIG_DIR, { recursive: true, mode: 0o700 })
    const settingsFilePath = path.join(CONFIG_DIR, "settings.json")

    try {
        const content = await fs.readFile(settingsFilePath, "utf-8")
        return JSON.parse(content)
    } catch (error) {
        if (error.code === "ENOENT") {
            await fs.writeFile(settingsFilePath, JSON.stringify({}, null, 2), { mode: 0o600 })
            return {}
        }
        if (error instanceof SyntaxError) {
            throw new Error("Your settings.json contains invalid JSON. It was not changed.")
        }
        throw new Error(`Unable to read settings.json: ${error.message}`)
    }
}

export async function saveApiKey(apiKey) {
    const settingsFilePath = path.join(CONFIG_DIR, "settings.json")
    const settingsContent = await getSettingsFile()
    await atomicWriteJson(settingsFilePath, {
        ...settingsContent,
        apiKey: apiKey.trim()
    })
}

export async function saveSetting(key, value) {
    if (!["model"].includes(key)) throw new Error(`Unknown setting: ${key}`)
    if (key === "model" && (typeof value !== "string" || value.trim() === "")) {
        throw new Error("Model name must be a non-empty string.")
    }
    const settings = await getSettingsFile()
    const settingsFilePath = path.join(CONFIG_DIR, "settings.json")
    await atomicWriteJson(settingsFilePath, { ...settings, [key]: value })
}

export async function removeApiKey() {
    const settings = await getSettingsFile()
    delete settings.apiKey
    const settingsFilePath = path.join(CONFIG_DIR, "settings.json")
    await atomicWriteJson(settingsFilePath, settings)
}

export async function getStoredApiKey() {
    const settings = await getSettingsFile()
    return settings.apiKey ? { apiKey: settings.apiKey } : { error: "API Key not found" }
}

export async function getApiKey() {
    const settings = await getSettingsFile()
    const apiKey = settings.apiKey || null
    if (!apiKey) {
        return { error: "API Key not found" }
    }

    try {
        await axios.get("https://api.groq.com/openai/v1/models", {
            headers: {
                "Authorization": `Bearer ${apiKey}`
            },
            timeout: 10000
        })
        return { apiKey }
    } catch (error) {
        if ([401, 403].includes(error.response?.status)) {
            return { error: "Invalid or expired API Key." }
        }
        if (error.code === "ECONNABORTED") {
            return { error: "Groq API validation timed out." }
        }
        return { error: `Unable to validate API key: ${error.message}` }
    }
}
