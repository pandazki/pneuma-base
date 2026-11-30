# Agent icons

The SVG files in this folder are the icons of the agent products named by their file names, in one
colour (`currentColor`). They are the package's monochrome variants (`claude.svg` for Claude Code and
Claude Desktop, `gemini.svg` for Gemini CLI, `githubcopilot.svg`, `qwen.svg` for Qwen Code, and the
file of the same name for the others), from the npm package `@lobehub/icons-static-svg`, version
1.106.0 (https://github.com/lobehub/lobe-icons), unchanged except that the width and height attributes
of the root element were removed, each `viewBox` was widened around the drawing so that the icons look
the same size side by side, and each path's data is written with a space between its numbers and
flags. The shapes are the same; the system's SVG reader, which draws them in the Mac app, misreads the
compact form. `agent.svg`, the mark of an agent of no known product, is this
project's own drawing. The product names and marks are trademarks of their owners; their
use here identifies the products and implies no endorsement.

The package is licensed under the MIT License:

MIT License

Copyright (c) 2023 LobeHub

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
