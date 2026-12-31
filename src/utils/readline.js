import readline from "readline/promises"

const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout
})

export default rl

export async function askHidden(prompt) {
    if (!process.stdin.isTTY) return rl.question(prompt)

    process.stdout.write(prompt)
    process.stdin.setRawMode(true)
    process.stdin.setEncoding("utf8")
    process.stdin.resume()

    let value = ""
    return new Promise((resolve) => {
        const onData = (character) => {
            if (character === "\r" || character === "\n" || character === "\u0003") {
                process.stdin.removeListener("data", onData)
                process.stdin.setRawMode(false)
                process.stdin.pause()
                process.stdout.write("\n")
                resolve(character === "\u0003" ? "" : value)
            } else if (character === "\u007f" || character === "\b") {
                value = value.slice(0, -1)
                process.stdout.write("\b \b")
            } else if (character >= " ") {
                value += character
                process.stdout.write("*")
            }
        }
        process.stdin.on("data", onData)
    })
}