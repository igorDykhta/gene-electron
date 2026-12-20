const { app, dialog, nativeImage } = require("electron");
const { join } = require("node:path");
const { writeFileSync } = require("node:fs");
const assert = require("node:assert/strict");
module.exports = async function smoke(win, db) {
  const evaluate = (code) => win.webContents.executeJavaScript(code, true);
  async function wait(expr) {
    for (let i = 0; i < 80; i++) {
      if (await evaluate(expr)) return;
      await new Promise((r) => setTimeout(r, 80));
    }
    throw Error(
      "Timeout waiting for " +
        expr +
        "\\n" +
        (await evaluate("document.body.innerText.slice(0,1400)")),
    );
  }
  const caption = (t) =>
    `[...document.querySelectorAll("button")].find(x=>x.textContent.trim()===${JSON.stringify(t)})`;
  async function click(t) {
    const expr = caption(t);
    await wait("!!(" + expr + ")");
    await evaluate(expr + ".click()");
  }
  async function input(label, val) {
    const expr = `[...document.querySelectorAll("label")].find(x=>x.querySelector("span")?.textContent===${JSON.stringify(label)})?.querySelector("input,textarea")`;
    await wait("!!(" + expr + ")");
    await evaluate(
      `(()=>{const el=${expr};Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el),'value').set.call(el,${JSON.stringify(val)});el.dispatchEvent(new Event('input',{bubbles:true}))})()`,
    );
  }
  const snap = async (name) => {
    if (process.env.GENE_CAPTURE) {
      await new Promise((r) => setTimeout(r, 190));
      writeFileSync(
        join(process.env.GENE_CAPTURE, name + ".png"),
        (await win.webContents.capturePage()).toPNG(),
      );
    }
  };
  try {
    await wait(
      "document.querySelector('.detail h1')?.textContent==='Adam Studio'",
    );
    await snap("register");
    assert.equal(await evaluate("typeof require"), "undefined");
    await click("Marriage");
    await wait(
      "document.querySelector('.detail h1')?.textContent.includes('Eva')",
    );
    await click("Research");
    await wait("!!document.querySelector('.match')");
    await click("Family tree");
    await wait("!!document.querySelector('.pedigree .branches button')");
    await evaluate(
      "document.querySelector('.pedigree .branches button').click()",
    );
    await wait(
      "!document.querySelector('.modal button:nth-child(1):disabled')",
    );
    await click("Return to start");
    await evaluate(
      "document.querySelector('.modal button[aria-label=Close]').click()",
    );
    await click("Edit");
    await input("Comments and marginal notes", "O'Connor · зі Львова");
    await wait("document.body.innerText.includes('Draft saved')");
    await click("Save entry");
    await wait("document.body.innerText.includes('Connor')");
    await click("New entry");
    await evaluate("document.querySelector('.choices button').click()");
    await input("Given name", "Test Child");
    await input("Register year", "1910");
    await input("Entry №", "47a");
    await snap("editor");
    await click("Save entry");
    await wait(
      "document.querySelector('.detail h1')?.textContent==='Test Child'",
    );
    await win.reload();
    await wait(
      "document.querySelector('.detail h1')?.textContent==='Test Child'",
    );
    await click("Dictionaries");
    await wait("!!document.querySelector('.word')");
    await click("Map");
    await wait("!!document.querySelector('.leaflet-container')");
    await click("Books");
    await click("New book");
    await input("Book or volume name", "Trial volume");
    await click("Save book");
    await wait("!!document.querySelector('.book-side')");
    const media = join(db.folder, "test-image.png");
    writeFileSync(
      media,
      nativeImage
        .createFromBitmap(Buffer.alloc(320 * 240 * 4, 205), {
          width: 320,
          height: 240,
        })
        .toPNG(),
    );
    dialog.showOpenDialog = async () => ({
      canceled: false,
      filePaths: [media],
    });
    await click("Files");
    await wait("document.querySelector('.pan img')?.naturalWidth===320");
    await snap("books");
    for (let i = 0; i < 4; i++) {
      await evaluate("document.querySelector('button[title=Rotate]').click()");
      await wait(
        "(()=>{const p=document.querySelector('.pan').getBoundingClientRect(),i=document.querySelector('.pan img').getBoundingClientRect();return i.x>=p.x-1 && i.y>=p.y-1})()",
      );
    }
    await evaluate(
      "document.querySelector('.page-panel input[type=checkbox]').click()",
    );
    await click("Save page");
    await wait("document.body.innerText.includes('Assigned')");
    await click("Birth");
    await wait("!!document.querySelector('.editor .viewer img')");
    await input("Given name", "Scan example");
    await click("Save entry");
    await wait(
      "document.querySelector('.detail .pan img')?.naturalWidth===320",
    );
    await click("Library");
    await wait("!!document.querySelector('.settings')");
    dialog.showMessageBox = async () => ({ response: 1 });
    await click("Enable local agent");
    await wait("document.body.innerText.includes('Disable local agent')");
    const { Client } = require("@modelcontextprotocol/sdk/client/index.js"),
      {
        StdioClientTransport,
      } = require("@modelcontextprotocol/sdk/client/stdio.js");
    const client = new Client({ name: "register-smoke", version: "1" });
    const call = async (name, args = {}) => {
      const r = await client.callTool({ name, arguments: args });
      if (r.isError) throw Error(r.content[0].text);
      return r.content[0];
    };
    try {
      await client.connect(
        new StdioClientTransport({
          command: process.execPath,
          args: [join(__dirname, "../dist-electron/src-electron/mcp.js")],
          env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
        }),
      );
      assert.equal((await client.listTools()).tools.length, 8);
      const [p] = JSON.parse((await call("list_assigned_pages")).text);
      assert.equal(
        (
          await call("get_region", {
            page: p.id,
            box: { x: 0, y: 0, w: 0.5, h: 0.5 },
          })
        ).type,
        "image",
      );
      await call("submit_draft", {
        jobId: "demo",
        model: "mock",
        version: "1",
        entry: {
          kind: "Death",
          transcript: "Example",
          regions: [{ id: "area", page: p.id }],
          people: [{ id: "p1", role: "Deceased", given: "Agent test" }],
        },
      });
      assert.equal(db.stats().counts.Draft, 1);
    } finally {
      await client.close();
    }
    await click("Disable local agent");
    await evaluate(
      "document.querySelector('button[aria-label=Review]').click()",
    );
    await wait(
      "document.querySelector('.detail h1')?.textContent==='Agent Test'",
    );
    await click("Approve draft");
    await wait("document.body.innerText.includes('Queue clear')");
    assert.equal(db.stats().counts.Verified, 1);
    await click("Books");
    const pdf = join(db.folder, "test.pdf");
    writeFileSync(pdf, await win.webContents.printToPDF({ pageSize: "A4" }));
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [pdf] });
    await click("Files");
    await wait("document.querySelector('.pan img')?.naturalWidth>500");
    assert.equal(db.stats().counts.Birth, 3);
    assert.equal(db.stats().scratch.length, 0);
    console.log("Electron UI checks passed");
    app.quit();
  } catch (e) {
    await snap("error");
    throw e;
  }
};
