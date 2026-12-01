// Knowledge per SAP module (Settings → SAP MCP ADT Policy → Technical tests → Hints per module): added to the
// technical tests, the investigation of the alternatives and the investigation of the chosen alternative of the
// cases that mention one of the match terms. New hints can be saved from a case once a point is confirmed in SAP.

export const DEFAULT_MODULE_HINTS = [
    { name: 'SAP TM', match: '/SCMTMS/, SCMTMS, freight unit, unidad de flete, freight order, orden de flete',
      hint: 'TM documents (freight units, freight orders, bookings) are all /SCMTMS/TOR objects; the category (TOR_CAT: FU, TO, BO…) tells them apart, so check that an enhancement is reached for the category of the case. TM BAdIs of enhancement spot /SCMTMS/ES_TRANSP_ORDER_EXTEND are called through adapter classes (/SCMTMS/CL_TOR_BADI_AD_FACTORY, /SCMTMS/CL_TOR_BADI_AD_ROOT, _ITEM, _STAGE, _FU_STG); their registration and calls are in /SCMTMS/CL_TOR_D_GENERAL (local classes in its CCIMP, e.g. LCL_MODIFY_CUST_ENH) and /SCMTMS/CL_TOR_D_ITEM_TR_AM: read them. Header data: /SCMTMS/D_TORROT (TOR_ID with leading zeros, TOR_CAT, CHANGED_ON, DELETE_IND); stops: /SCMTMS/D_TORSTP (PARENT_KEY = root DB_KEY). Location address: I_TransportationLocation_2.LocationAddressID, then ADRC (COUNTRY, TRANSPZONE) when I_Address_2 returns no rows to the tool. The transportation cockpit layouts cannot be read with these tools: mark that check skipped and say it is manual. Data shown in the transportation cockpit lists (e.g. Freight Unit Stage List) without storing it: the cockpit view exit /SCMTMS/CL_UI_VIEWEXIT_PLN_NEW (methods ADAPT_DATA, _MODIFY_FU_DATA and the other _MODIFY_*_DATA) adapts the rows before they are shown; a custom subclass (Z) that redefines them, registered in the cockpit configuration, or an implicit enhancement there, fills calculated columns (confirmed at runtime in case TM-015: values set in _MODIFY_FU_DATA appear in the cockpit columns). Not Clean Core (exception).' },
];

// Generic rule of the investigations: a requirement that only SHOWS data is extended in the UI layer too.
export const UI_LAYER_RULE = `When the requirement only SHOWS data on a screen (a list column, a calculated field that is not stored), also look in the UI layer, not only in BAdIs and enhancement spots: view exit classes, feeder classes and UI data-interface classes of the module (searchObject with patterns such as '*VIEWEXIT*', '*VIEW_EXIT*', '*FEEDER*', '*UI*EXIT*' in the module's namespace), the methods that adapt the rows before they are shown (e.g. ADAPT_DATA, GET_DATA), and the customizing tables where the screen configuration registers a custom class (DD03L fields with EXIT or CLASS in the name). Say for each one whether a customer subclass can redefine it.`;

// Hints whose match terms appear in the texts (title, description, SAP area, object names).
export function moduleHintsText(settings, texts, heading = "HINTS FOR THE MODULE OF THIS CASE (from the platform settings)") {
  const pol = settings?.sap_impl_policy ?? {};
  const list = Array.isArray(pol.tech_test_module_hints) ? pol.tech_test_module_hints : DEFAULT_MODULE_HINTS;
  const text = (texts ?? []).filter(Boolean).join(" ").toLowerCase();
  const hs = list.filter(h => String(h?.hint ?? "").trim() && String(h?.match ?? "").split(",").map(t => t.trim().toLowerCase()).filter(Boolean).some(t => text.includes(t)));
  return hs.length ? `\n${heading}:\n${hs.map(h => `[${h.name || "module"}] ${String(h.hint).trim()}`).join("\n")}\n` : "";
}
