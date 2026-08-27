import { requestUrl } from 'obsidian';

function get_smart_server_url() {
  if (typeof window !== "undefined" && window.SMART_SERVER_URL_OVERRIDE) {
    return window.SMART_SERVER_URL_OVERRIDE;
  }
  return "https://connect.smartconnections.app";
}

function try_get_zlib() {
  if (typeof window?.require === "function") {
    try {
      return window.require("zlib");
    } catch {
    }
  }
  return null;
}

function inflate_deflate_data(compressed) {
  const zlib = try_get_zlib();
  if (!zlib) {
    throw new Error("zlib not available (maybe Obsidian mobile?).");
  }
  const buf = Buffer.from(compressed);
  const out = zlib.inflateRawSync(buf);
  return new Uint8Array(out.buffer, out.byteOffset, out.length);
}

function to_array_buffer_view(zipBuffer) {
  if (ArrayBuffer.isView(zipBuffer)) {
    return { buffer: zipBuffer.buffer, byteOffset: zipBuffer.byteOffset, byteLength: zipBuffer.byteLength };
  }
  return { buffer: zipBuffer, byteOffset: 0, byteLength: zipBuffer.byteLength };
}

export async function parse_zip_into_files(zipBuffer) {
  const { buffer, byteOffset, byteLength } = to_array_buffer_view(zipBuffer);
  const dv = new DataView(buffer, byteOffset, byteLength);
  let offset = 0;
  const length = dv.byteLength;
  const files = [];
  let pluginManifest = null;
  while (offset + 4 <= length) {
    const localSig = dv.getUint32(offset, true);
    if (localSig === 33639248 || localSig === 134695760) {
      break;
    }
    if (localSig !== 67324752) {
      break;
    }
    offset += 4;
    const versionNeeded = dv.getUint16(offset, true);
    const generalPurposeBitFlag = dv.getUint16(offset + 2, true);
    const compressionMethod = dv.getUint16(offset + 4, true);
    offset += 6;
    const lastModTimeDate = dv.getUint32(offset, true);
    offset += 4;
    let crc32 = dv.getUint32(offset, true);
    let compressedSize = dv.getUint32(offset + 4, true);
    let uncompressedSize = dv.getUint32(offset + 8, true);
    offset += 12;
    const fileNameLen = dv.getUint16(offset, true);
    const extraLen = dv.getUint16(offset + 2, true);
    offset += 4;
    const fileNameBytes = new Uint8Array(zipBuffer.slice(offset, offset + fileNameLen));
    const fileName = new TextDecoder("utf-8").decode(fileNameBytes);
    offset += fileNameLen;
    offset += extraLen;
    const hasDataDescriptor = (generalPurposeBitFlag & 8) !== 0;
    let compDataStart = offset;
    let compDataEnd;
    if (!hasDataDescriptor) {
      compDataEnd = compDataStart + compressedSize;
    } else {
      let scanPos = compDataStart;
      let foundSig = false;
      while (scanPos + 4 <= length) {
        const sig = dv.getUint32(scanPos, true);
        if (sig === 134695760 || sig === 67324752 || sig === 33639248) {
          foundSig = true;
          break;
        }
        scanPos++;
      }
      compDataEnd = foundSig ? scanPos : length;
    }
    if (compDataEnd > length) {
      break;
    }
    const fileDataCompressed = new Uint8Array(zipBuffer.slice(compDataStart, compDataEnd));
    offset = compDataEnd;
    if (hasDataDescriptor) {
      if (offset + 4 <= length) {
        const ddSig = dv.getUint32(offset, true);
        if (ddSig === 134695760) {
          offset += 4;
        }
        if (offset + 12 <= length) {
          crc32 = dv.getUint32(offset, true);
          compressedSize = dv.getUint32(offset + 4, true);
          uncompressedSize = dv.getUint32(offset + 8, true);
          offset += 12;
        } else {
          break;
        }
      }
    }
    let rawData;
    if (compressionMethod === 0) {
      rawData = fileDataCompressed;
    } else if (compressionMethod === 8) {
      rawData = inflate_deflate_data(fileDataCompressed);
    } else {
      continue;
    }
    files.push({ fileName, data: rawData });
    if (fileName.toLowerCase().endsWith("manifest.json") && !fileName.includes("/")) {
      try {
        pluginManifest = JSON.parse(new TextDecoder("utf-8").decode(rawData));
      } catch {
      }
    }
  }
  return { files, pluginManifest };
}

export async function write_files_with_adapter(adapter, baseFolder, files) {
  const hasWriteBinary = typeof adapter.writeBinary === "function";
  if (!await adapter.exists(baseFolder)) {
    await adapter.mkdir(baseFolder);
  }
  for (const { fileName, data } of files) {
    const fullPath = baseFolder + "/" + fileName;
    if (hasWriteBinary) {
      await adapter.writeBinary(fullPath, data);
    } else {
      const base64 = btoa(String.fromCharCode(...data));
      await adapter.write(fullPath, base64);
    }
  }
}

export async function fetch_plugin_zip(repoName, token) {
  const resp = await requestUrl({
    url: `${get_smart_server_url()}/plugin_download`,
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${token}`
    },
    body: JSON.stringify({ repo: repoName })
  });
  if (resp.status !== 200) {
    throw new Error(`plugin_download error ${resp.status}: ${resp.text}`);
  }
  const ab = resp.arrayBuffer;
  if (ab.byteLength < 4) {
    throw new Error("Server returned too few bytes, not a valid ZIP.");
  }
  const dv = new DataView(ab);
  if (dv.getUint32(0, true) !== 67324752) {
    const txt = new TextDecoder().decode(new Uint8Array(ab));
    throw new Error(`Server did not return a valid ZIP. Text:
${txt}`);
  }
  return ab;
}

export async function enable_plugin(app, plugin_id) {
  await app.plugins.enablePlugin(plugin_id);
  app.plugins.enabledPlugins.add(plugin_id);
  app.plugins.requestSaveConfig();
  app.plugins.loadManifests();
}

export { get_smart_server_url };