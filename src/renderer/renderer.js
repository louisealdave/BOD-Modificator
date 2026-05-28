// @ts-check
// Renderer script — runs in the Electron browser context.
// Uses window.electronAPI exposed by the preload script.

/** @type {HTMLSelectElement} */
const erpSelect = document.getElementById("erp-select");
/** @type {HTMLSelectElement} */
const scenarioSelect = document.getElementById("scenario-select");
/** @type {HTMLSelectElement} */
const countrySelect = document.getElementById("country-select");
/** @type {HTMLInputElement} */
const accountingEntityInput = document.getElementById("accounting-entity-input");
/** @type {HTMLButtonElement} */
const browseBodBtn = document.getElementById("browse-bod-btn");
/** @type {HTMLSpanElement} */
const selectedFileName = document.getElementById("selected-file-name");
/** @type {HTMLDivElement} */
const uploadHint = document.getElementById("upload-hint");
/** @type {HTMLButtonElement} */
const modifyBtn = document.getElementById("modify-btn");
/** @type {HTMLButtonElement} */
const downloadBtn = document.getElementById("download-btn");
/** @type {HTMLDivElement} */
const statusDiv = document.getElementById("status");

/** Stores the output file path from the last successful modification. */
let lastOutputFilePath = null;
/** Stores the user-selected base BOD file path. */
let selectedBaseBodPath = null;

/** Update the upload hint based on ERP and country selections. */
function updateUploadHint() {
  const erpText = erpSelect.options[erpSelect.selectedIndex]?.text || "";
  const countryText = countrySelect.options[countrySelect.selectedIndex]?.text || "";

  if (erpSelect.value && countrySelect.value) {
    uploadHint.textContent = `⚠ To avoid data inconsistency, ensure the BOD file is from ${erpText} for ${countryText}`;
    uploadHint.className = "hint warning";
    browseBodBtn.disabled = false;
  } else {
    uploadHint.textContent = "Select ERP and Country first";
    uploadHint.className = "hint";
    browseBodBtn.disabled = true;
  }
}

function updateModifyButton() {
  const allSelected =
    erpSelect.value !== "" &&
    scenarioSelect.value !== "" &&
    countrySelect.value !== "" &&
    accountingEntityInput.value.trim() !== "" &&
    selectedBaseBodPath !== null;
  modifyBtn.disabled = !allSelected;
}

function showStatus(message, type) {
  statusDiv.textContent = message;
  statusDiv.className = "status " + type;
}

function clearStatus() {
  statusDiv.textContent = "";
  statusDiv.className = "status";
}

function populateDropdown(select, items, placeholder) {
  select.innerHTML = "";
  const defaultOpt = document.createElement("option");
  defaultOpt.value = "";
  defaultOpt.textContent = placeholder;
  select.appendChild(defaultOpt);
  for (const item of items) {
    const opt = document.createElement("option");
    opt.value = item.value;
    opt.textContent = item.label;
    select.appendChild(opt);
  }
}

async function loadDropdowns() {
  try {
    const [erps, scenarios, countries] = await Promise.all([
      window.electronAPI.getAvailableERPs(),
      window.electronAPI.getAvailableScenarios(),
      window.electronAPI.getAvailableCountries(),
    ]);
    populateDropdown(erpSelect, erps.map((e) => ({ value: e.id, label: e.name })), "-- Select ERP --");
    populateDropdown(scenarioSelect, scenarios.map((s) => ({ value: s.id, label: s.name })), "-- Select Scenario --");
    const sortedCountries = [...countries].sort((a, b) => a.countryName.localeCompare(b.countryName));
    populateDropdown(countrySelect, sortedCountries.map((c) => ({ value: c.countryCode, label: c.countryName })), "-- Select Country --");
  } catch (err) {
    showStatus("Failed to load configuration: " + err.message, "error");
  }
}

// --- Event listeners ---

erpSelect.addEventListener("change", () => {
  clearStatus();
  updateUploadHint();
  // Reset file selection when ERP changes
  selectedBaseBodPath = null;
  selectedFileName.textContent = "No file selected";
  updateModifyButton();
});

scenarioSelect.addEventListener("change", () => {
  clearStatus();
  updateModifyButton();
});

countrySelect.addEventListener("change", () => {
  clearStatus();
  updateUploadHint();
  // Reset file selection when country changes
  selectedBaseBodPath = null;
  selectedFileName.textContent = "No file selected";
  updateModifyButton();
});

accountingEntityInput.addEventListener("input", () => {
  clearStatus();
  updateModifyButton();
});

browseBodBtn.addEventListener("click", async () => {
  try {
    const result = await window.electronAPI.browseBaseBod();
    if (!result.cancelled && result.filePath) {
      selectedBaseBodPath = result.filePath;
      // Show just the filename, not the full path
      const parts = result.filePath.replace(/\\/g, "/").split("/");
      selectedFileName.textContent = parts[parts.length - 1];
      updateModifyButton();
    }
  } catch (err) {
    showStatus("Browse error: " + err.message, "error");
  }
});

modifyBtn.addEventListener("click", async () => {
  clearStatus();
  modifyBtn.disabled = true;
  downloadBtn.disabled = true;
  lastOutputFilePath = null;

  try {
    const result = await window.electronAPI.executeModification(
      erpSelect.value,
      scenarioSelect.value,
      countrySelect.value,
      accountingEntityInput.value.trim(),
      selectedBaseBodPath,
    );

    if (result.success) {
      lastOutputFilePath = result.outputFilePath;
      downloadBtn.disabled = false;
      showStatus("Modification saved to: " + result.outputFilePath, "success");
    } else {
      showStatus(result.error || "Modification failed.", "error");
    }
  } catch (err) {
    showStatus("Error: " + err.message, "error");
  } finally {
    updateModifyButton();
  }
});

downloadBtn.addEventListener("click", async () => {
  if (!lastOutputFilePath) return;
  try {
    const result = await window.electronAPI.downloadOutputFile(lastOutputFilePath);
    if (result.cancelled) return;
    if (result.success) {
      showStatus("Downloaded to: " + result.destinationPath, "success");
      // Reset UI after successful download
      setTimeout(() => {
        erpSelect.value = "";
        scenarioSelect.value = "";
        countrySelect.value = "";
        accountingEntityInput.value = "";
        selectedBaseBodPath = null;
        selectedFileName.textContent = "No file selected";
        lastOutputFilePath = null;
        downloadBtn.disabled = true;
        browseBodBtn.disabled = true;
        updateUploadHint();
        updateModifyButton();
        clearStatus();
      }, 1500);
    } else {
      showStatus("Download failed: " + (result.error || "Unknown error"), "error");
    }
  } catch (err) {
    showStatus("Download error: " + err.message, "error");
  }
});

// --- Initialise ---
loadDropdowns();
