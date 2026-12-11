// Auto Config by a class ADT can run (IF_OO_ADT_CLASSRUN): the platform writes the local helper class
// ZCL_ARENA_AUTOCFG ($TMP, never transported), runs it with POST /sap/bc/adt/oo/classrun/<class> and reads its console
// output. The class creates the object with SAP's own function modules (not by writing to tables), so the object gets
// its checks, its TADIR entry and its transport entry like in the SAP GUI transaction.
// First kind: report transactions (SE93) with RPY_TRANSACTION_INSERT.

export const AUTOCFG_CLASS = 'ZCL_ARENA_AUTOCFG';

/** A blueprint object that is a transaction code (SE93): a repository object, not SPRO customizing. */
export function isTransactionObject(obj) {
  const d = String(obj?.description ?? '').replace(/^\s*\[[^\]]*\]\s*/, '').trim();
  return obj?.type === 'transaction' || /\bSE93\b/.test(d) || /^(transacci[oó]n|transaction)\b/i.test(d);
}

const abapStr = s => String(s ?? '').replace(/'/g, "''");

/** Transaction data from the blueprint object and its guide ("Texto breve: …" / "Short text: …"). */
export function transactionPlan(obj, { guide = '', pkg = '', transport = '' } = {}) {
  const desc = String(obj?.description ?? '');
  const tcode = String(obj?.name ?? '').trim().toUpperCase();
  const prog = (desc.match(/\b(?:programa|reporte|program|report)\s+([ZY][A-Z0-9_/]+)/i)?.[1]
    ?? guide.match(/Programa:\s*([ZY][A-Z0-9_/]+)/i)?.[1] ?? '').toUpperCase();
  const auth = (desc.match(/\b([ZY][A-Z0-9]*AO_[A-Z0-9_]+)\b/)?.[1] ?? '').toUpperCase();
  const text = (guide.match(/(?:Texto breve|Short text):\s*(.+)/i)?.[1] ?? tcode).trim().slice(0, 36);
  return { tcode, prog, dynpro: '1000', text, auth, pkg: String(pkg ?? '').trim().toUpperCase(), transport: String(transport ?? '').trim().toUpperCase() };
}

export function transactionPlanProblems(p) {
  const out = [];
  if (!/^[YZ][A-Z0-9_/]{1,19}$/.test(p.tcode)) out.push(`transaction code ${p.tcode || '(empty)'} is not a customer name of up to 20 characters`);
  if (!p.prog) out.push('the program is not in the object description');
  if (!p.pkg || p.pkg === '$TMP') out.push('no development package set for the case');
  if (!/^[A-Z0-9]{3}K\d{6}$/.test(p.transport)) out.push('no workbench transport set for the case');
  return out;
}

/** Source of ZCL_ARENA_AUTOCFG that checks (simulate) or creates (create) a report transaction. */
export function transactionClassSource(p, { simulate = true, caseRef = '' } = {}) {
  return `CLASS zcl_arena_autocfg DEFINITION PUBLIC FINAL CREATE PUBLIC.
  " Arena Auto Config helper: local class ($TMP), rewritten on every run, never transported.
  PUBLIC SECTION.
    INTERFACES if_oo_adt_classrun.
ENDCLASS.

CLASS zcl_arena_autocfg IMPLEMENTATION.
  METHOD if_oo_adt_classrun~main.
    " ${abapStr(caseRef)} · transaction ${p.tcode} · ${simulate ? 'simulate' : 'create'}
    DATA(lv_simulate) = ${simulate ? 'abap_true' : 'abap_false'}.
    DATA lv_tcode TYPE tstc-tcode VALUE '${abapStr(p.tcode)}'.
    DATA lv_prog  TYPE tstc-pgmna VALUE '${abapStr(p.prog)}'.
    DATA lv_dynnr TYPE tstc-dypno VALUE '${abapStr(p.dynpro)}'.
    DATA lv_text  TYPE tstct-ttext VALUE '${abapStr(p.text)}'.
    DATA lv_pkg   TYPE tdevc-devclass VALUE '${abapStr(p.pkg)}'.
    DATA lv_tr    TYPE e070-trkorr VALUE '${abapStr(p.transport)}'.
    DATA lv_auth  TYPE tobj-objct VALUE '${abapStr(p.auth)}'.
    DATA lv_lang  TYPE sy-langu.
    DATA lv_type  TYPE c LENGTH 1 VALUE 'R'.
    DATA lv_x     TYPE c LENGTH 1 VALUE 'X'.
    DATA lv_ok    TYPE abap_bool VALUE abap_true.
    lv_lang = sy-langu.

    out->write( |ARENA AUTO CONFIG · { lv_tcode } · { COND string( WHEN lv_simulate = abap_true THEN 'SIMULACION' ELSE 'CREAR' ) } · { sy-sysid }/{ sy-mandt } · { sy-uname }| ).

    SELECT SINGLE tcode, pgmna, dypno FROM tstc WHERE tcode = @lv_tcode INTO @DATA(ls_tstc).
    IF sy-subrc = 0.
      out->write( |EXISTS { ls_tstc-tcode }: program { ls_tstc-pgmna } screen { ls_tstc-dypno }| ).
      SELECT SINGLE devclass FROM tadir WHERE pgmid = 'R3TR' AND object = 'TRAN' AND obj_name = @lv_tcode INTO @DATA(lv_have_pkg).
      out->write( |TADIR package { lv_have_pkg }| ).
      RETURN.
    ENDIF.

    SELECT SINGLE name FROM trdir WHERE name = @lv_prog INTO @DATA(lv_p).
    IF sy-subrc <> 0. out->write( |ERROR program { lv_prog } does not exist| ). lv_ok = abap_false. ELSE. out->write( |OK program { lv_prog }| ). ENDIF.
    SELECT SINGLE devclass FROM tdevc WHERE devclass = @lv_pkg INTO @DATA(lv_d).
    IF sy-subrc <> 0. out->write( |ERROR package { lv_pkg } does not exist| ). lv_ok = abap_false. ELSE. out->write( |OK package { lv_pkg }| ). ENDIF.
    SELECT SINGLE trkorr, trstatus, trfunction FROM e070 WHERE trkorr = @lv_tr INTO @DATA(ls_tr).
    IF sy-subrc <> 0 OR ls_tr-trstatus <> 'D'.
      out->write( |ERROR transport { lv_tr } does not exist or is not modifiable| ). lv_ok = abap_false.
    ELSE.
      out->write( |OK transport { lv_tr } ({ ls_tr-trfunction })| ).
    ENDIF.
    IF lv_auth IS NOT INITIAL.
      SELECT SINGLE objct FROM tobj WHERE objct = @lv_auth INTO @DATA(lv_o).
      IF sy-subrc <> 0. out->write( |WARNING authorization object { lv_auth } does not exist| ). ELSE. out->write( |OK authorization object { lv_auth } (set it in SE93 > Values; not set by Auto Config)| ). ENDIF.
    ENDIF.

    SELECT parameter, paramtype, structure FROM fupararef WHERE funcname = 'RPY_TRANSACTION_INSERT' INTO TABLE @DATA(lt_par).
    IF lt_par IS INITIAL. out->write( 'ERROR function module RPY_TRANSACTION_INSERT not found' ). RETURN. ENDIF.

    TYPES: BEGIN OF ty_cand, name TYPE abap_parmname, ref TYPE REF TO data, END OF ty_cand.
    DATA lt_cand TYPE STANDARD TABLE OF ty_cand WITH EMPTY KEY.
    lt_cand = VALUE #( ( name = 'TRANSACTION' ref = REF #( lv_tcode ) )
                       ( name = 'PROGRAM' ref = REF #( lv_prog ) )
                       ( name = 'DYNPRO' ref = REF #( lv_dynnr ) )
                       ( name = 'LANGUAGE' ref = REF #( lv_lang ) )
                       ( name = 'DEVELOPMENT_CLASS' ref = REF #( lv_pkg ) )
                       ( name = 'TRANSPORT_NUMBER' ref = REF #( lv_tr ) )
                       ( name = 'TRANSACTION_TYPE' ref = REF #( lv_type ) )
                       ( name = 'SHORTTEXT' ref = REF #( lv_text ) )
                       ( name = 'HTML_ENABLED' ref = REF #( lv_x ) )
                       ( name = 'JAVA_ENABLED' ref = REF #( lv_x ) )
                       ( name = 'WINGUI_ENABLED' ref = REF #( lv_x ) ) ).
    DATA lt_ptab TYPE abap_func_parmbind_tab.
    LOOP AT lt_cand INTO DATA(ls_c).
      READ TABLE lt_par INTO DATA(ls_par) WITH KEY parameter = ls_c-name paramtype = 'I'.
      IF sy-subrc = 0.
        DATA lr_val TYPE REF TO data.
        FIELD-SYMBOLS: <lv_src> TYPE any, <lv_dst> TYPE any.
        lr_val = ls_c-ref.
        IF ls_par-structure IS NOT INITIAL.
          TRY.
              CREATE DATA lr_val TYPE (ls_par-structure).
              ASSIGN ls_c-ref->* TO <lv_src>.
              ASSIGN lr_val->* TO <lv_dst>.
              <lv_dst> = <lv_src>.
            CATCH cx_root INTO DATA(lx_typ).
              lr_val = ls_c-ref.
              out->write( |WARNING could not type { ls_c-name } as { ls_par-structure }: { lx_typ->get_text( ) }| ).
          ENDTRY.
        ENDIF.
        INSERT VALUE #( name = ls_c-name kind = abap_func_exporting value = lr_val ) INTO TABLE lt_ptab.
      ELSE.
        out->write( |WARNING parameter { ls_c-name } is not in RPY_TRANSACTION_INSERT here: not passed| ).
      ENDIF.
    ENDLOOP.
    LOOP AT lt_par INTO ls_par WHERE paramtype = 'I'.
      IF NOT line_exists( lt_cand[ name = ls_par-parameter ] ).
        out->write( |INFO optional parameter { ls_par-parameter } ({ ls_par-structure }) left empty| ).
      ENDIF.
    ENDLOOP.

    IF lv_ok = abap_false. out->write( 'STOP: fix the errors above' ). RETURN. ENDIF.
    IF lv_simulate = abap_true.
      out->write( |SIMULATION OK: would create { lv_tcode } (program { lv_prog }, screen { lv_dynnr }, text "{ lv_text }") in { lv_pkg } / { lv_tr }| ).
      RETURN.
    ENDIF.

    DATA lt_etab TYPE abap_func_excpbind_tab.
    DATA lv_i TYPE i VALUE 1.
    LOOP AT lt_par INTO ls_par WHERE paramtype = 'X'.
      INSERT VALUE #( name = ls_par-parameter value = lv_i ) INTO TABLE lt_etab.
      lv_i = lv_i + 1.
    ENDLOOP.
    INSERT VALUE #( name = 'OTHERS' value = 99 ) INTO TABLE lt_etab.
    TRY.
        CALL FUNCTION 'RPY_TRANSACTION_INSERT' PARAMETER-TABLE lt_ptab EXCEPTION-TABLE lt_etab.
      CATCH cx_sy_dyn_call_error INTO DATA(lx).
        out->write( |ERROR call failed: { lx->get_text( ) }| ). RETURN.
    ENDTRY.
    IF sy-subrc <> 0.
      DATA(lv_exc) = VALUE abap_excpname( ).
      LOOP AT lt_etab INTO DATA(ls_e) WHERE value = sy-subrc. lv_exc = ls_e-name. ENDLOOP.
      out->write( |ERROR RPY_TRANSACTION_INSERT exception { lv_exc } (sy-subrc { sy-subrc }) { sy-msgid } { sy-msgno } { sy-msgv1 } { sy-msgv2 }| ).
      ROLLBACK WORK.
      RETURN.
    ENDIF.
    COMMIT WORK AND WAIT.
    SELECT SINGLE tcode, pgmna, dypno FROM tstc WHERE tcode = @lv_tcode INTO @ls_tstc.
    IF sy-subrc = 0. out->write( |CREATED { ls_tstc-tcode }: program { ls_tstc-pgmna } screen { ls_tstc-dypno }| ). ELSE. out->write( 'ERROR not found in TSTC after the call' ). RETURN. ENDIF.
    SELECT SINGLE devclass FROM tadir WHERE pgmid = 'R3TR' AND object = 'TRAN' AND obj_name = @lv_tcode INTO @lv_have_pkg.
    out->write( |TADIR package { lv_have_pkg }| ).
    SELECT trkorr FROM e071 WHERE pgmid = 'R3TR' AND object = 'TRAN' AND obj_name = @lv_tcode INTO TABLE @DATA(lt_e071).
    LOOP AT lt_e071 INTO DATA(ls_e071). out->write( |TRANSPORT entry { ls_e071-trkorr }| ). ENDLOOP.
    IF lt_e071 IS INITIAL. out->write( 'WARNING no transport entry (E071) found' ). ENDIF.
  ENDMETHOD.
ENDCLASS.
`;
}

/** Outcome of a run from its console output. */
export function autoConfigOutcome(text) {
  const t = String(text ?? '');
  if (/^(CREATED|UPDATED) /m.test(t)) return 'created';
  if (/^EXISTS /m.test(t)) return 'exists';
  if (/^SIMULATION OK/m.test(t)) return 'simulated';
  if (/^VERIFIED /m.test(t)) return 'exists';
  if (/^(ERROR|STOP|NOT_READY)/m.test(t)) return 'error';
  return 'unknown';
}

// ── Second kind: rows of a maintenance view (SM30) ──────────────────────────────────────────────────────────────────
// The plan is explicit in the object's spec (autoCfgView): view, base table, key field, keys and the field values to
// set. The class changes the rows with SAP's view maintenance (VIEW_MAINTENANCE_LOW_LEVEL / VIEW_MAINTENANCE_NO_DIALOG),
// so the view's events, checks, locks and the customizing transport entries run as in SM30. It only changes rows that
// exist; it does not create or delete rows. Simulate reads the view the same way and shows the differences.

/** A config object with an explicit SM30 plan in its spec. */
export function isViewRowsObject(spec) {
  return !!(spec?.autoCfgView?.view);
}

export function viewRowsPlan(spec) {
  const v = spec?.autoCfgView ?? {};
  const up = s => String(s ?? '').trim().toUpperCase();
  return {
    view: up(v.view), table: up(v.table), keyField: up(v.keyField),
    keys: (v.keys ?? []).map(up).filter(Boolean),
    set: Object.entries(v.set ?? {}).map(([field, value]) => ({ field: up(field), value: String(value ?? '') })),
    guard: v.guard ? { action: up(v.guard.action), context: up(v.guard.context), impl: up(v.guard.impl), note: v.guard.note ?? '' } : null,
    transport: up(spec?.autoCfgTransport),
    createText: '',
  };
}

/** The customizing request the run uses: the object's own, else the case's; with none, the class finds or creates
 *  a modifiable customizing request (type W) with the case's transport description. */
export function withCustomizingRequest(plan, { caseTransport = '', description = '' } = {}) {
  const transport = plan.transport || String(caseTransport ?? '').trim().toUpperCase();
  return { ...plan, transport, createText: transport ? '' : String(description ?? '').trim().slice(0, 60) };
}

/** Customizing request the run found or created, from its console output ("CUSTOMIZING_REQUEST <nr> found|created"). */
export function customizingRequestOf(text) {
  const m = String(text ?? '').match(/^CUSTOMIZING_REQUEST ([A-Z0-9]{3}K\d{6}) (found|created)/m);
  return m ? { request: m[1], how: m[2] } : null;
}

export function viewRowsPlanProblems(p) {
  const out = [];
  if (!/^[A-Z0-9_/]{1,30}$/.test(p.view)) out.push('no maintenance view');
  if (!/^[A-Z0-9_/]{1,30}$/.test(p.table)) out.push('no base table');
  if (!/^[A-Z0-9_]{1,30}$/.test(p.keyField)) out.push('no key field');
  if (!p.keys.length) out.push('no rows (keys)');
  if (!p.set.length || p.set.some(s => !/^[A-Z0-9_]{1,30}$/.test(s.field))) out.push('no fields to set');
  return out;
}

/** Source of ZCL_ARENA_AUTOCFG that compares (simulate) or changes (update) rows of a maintenance view. */
export function viewRowsClassSource(p, { simulate = true, caseRef = '' } = {}) {
  const keys = p.keys.map(k => `( \`${abapStr(k)}\` )`).join(' ');
  const sets = p.set.map(s => `( field = '${abapStr(s.field)}' value = \`${abapStr(s.value)}\` )`).join(' ');
  const g = p.guard;
  return `CLASS zcl_arena_autocfg DEFINITION PUBLIC FINAL CREATE PUBLIC.
  " Arena Auto Config helper: local class ($TMP), rewritten on every run, never transported.
  PUBLIC SECTION.
    INTERFACES if_oo_adt_classrun.
ENDCLASS.

CLASS zcl_arena_autocfg IMPLEMENTATION.
  METHOD if_oo_adt_classrun~main.
    " ${abapStr(caseRef)} · view ${p.view} · ${simulate ? 'simulate' : 'update'}
    TYPES: BEGIN OF ty_set, field TYPE fieldname, value TYPE string, END OF ty_set.
    DATA lt_keys TYPE STANDARD TABLE OF string WITH EMPTY KEY.
    DATA lt_set  TYPE STANDARD TABLE OF ty_set WITH EMPTY KEY.
    DATA(lv_simulate) = ${simulate ? 'abap_true' : 'abap_false'}.
    DATA lv_view  TYPE tabname VALUE '${abapStr(p.view)}'.
    DATA lv_table TYPE tabname VALUE '${abapStr(p.table)}'.
    DATA lv_keyf  TYPE fieldname VALUE '${abapStr(p.keyField)}'.
    DATA lv_tr    TYPE e070-trkorr VALUE '${abapStr(p.transport)}'.
    DATA lv_ok    TYPE abap_bool VALUE abap_true.
    lt_keys = VALUE #( ${keys} ).
    lt_set  = VALUE #( ${sets} ).

    out->write( |ARENA AUTO CONFIG · SM30 { lv_view } · { COND string( WHEN lv_simulate = abap_true THEN 'SIMULACION' ELSE 'ACTUALIZAR' ) } · { sy-sysid }/{ sy-mandt } · { sy-uname }| ).

    SELECT SINGLE cccategory, cccoractiv FROM t000 WHERE mandt = @sy-mandt INTO @DATA(ls_t000).
    IF ls_t000-cccoractiv <> '1'.
      out->write( |ERROR client { sy-mandt } does not record customizing changes automatically (T000-CCCORACTIV = '{ ls_t000-cccoractiv }')| ). lv_ok = abap_false.
    ELSE.
      out->write( |OK client { sy-mandt } records customizing changes in transports| ).
    ENDIF.

    SELECT SINGLE tabname FROM tvdir WHERE tabname = @lv_view INTO @DATA(lv_tv).
    IF sy-subrc <> 0. out->write( |ERROR { lv_view } has no maintenance dialog (TVDIR)| ). RETURN. ENDIF.
    out->write( |OK maintenance view { lv_view }| ).

    " Customizing request: the given one; else a modifiable one (type W) with the case's text; else one is created.
    DATA lv_trtext TYPE e07t-as4text VALUE '${abapStr(p.createText)}'.
    DATA(lv_tr_create) = abap_false.
    IF lv_tr IS INITIAL AND lv_trtext IS NOT INITIAL.
      SELECT a~trkorr FROM e070 AS a INNER JOIN e07t AS t ON t~trkorr = a~trkorr
        WHERE a~trfunction = 'W' AND a~trstatus = 'D' AND a~strkorr = ' ' AND t~as4text = @lv_trtext
        ORDER BY a~trkorr DESCENDING INTO TABLE @DATA(lt_found) UP TO 1 ROWS.
      IF lt_found IS NOT INITIAL.
        lv_tr = lt_found[ 1 ]-trkorr.
        out->write( |CUSTOMIZING_REQUEST { lv_tr } found ("{ lv_trtext }")| ).
      ELSE.
        lv_tr_create = abap_true.
        out->write( |INFO no customizing request "{ lv_trtext }": { COND string( WHEN lv_simulate = abap_true THEN 'the update will create it' ELSE 'creating it' ) }| ).
      ENDIF.
    ENDIF.
    IF lv_tr_create = abap_false.
      SELECT SINGLE trkorr, trstatus, trfunction FROM e070 WHERE trkorr = @lv_tr INTO @DATA(ls_tr).
      IF lv_tr IS INITIAL.
        out->write( 'ERROR no customizing request given and no case transport description' ). lv_ok = abap_false.
      ELSEIF sy-subrc <> 0 OR ls_tr-trstatus <> 'D' OR ls_tr-trfunction <> 'W'.
        out->write( |ERROR { lv_tr } is not a modifiable customizing request (type W, status D)| ). lv_ok = abap_false.
      ELSE.
        out->write( |OK customizing request { lv_tr }| ).
      ENDIF.
    ENDIF.
${g ? `
    " Guard: ${abapStr(g.note)}
    DATA lv_gact TYPE c LENGTH 30 VALUE '${abapStr(g.action)}'.
    DATA lv_gctx TYPE c LENGTH 30 VALUE '${abapStr(g.context)}'.
    DATA lv_gimp TYPE c LENGTH 20 VALUE '${abapStr(g.impl)}'.
    SELECT SINGLE inactive FROM ppftttcu WHERE name = @lv_gact AND contxtname = @lv_gctx INTO @DATA(lv_ginact).
    IF sy-subrc <> 0.
      out->write( |ERROR PPF action { lv_gact } not found in profile { lv_gctx }| ). lv_ok = abap_false.
    ELSE.
      SELECT SINGLE imp_name FROM sxc_attr WHERE imp_name = @lv_gimp AND active = 'X' INTO @DATA(lv_gimpl).
      DATA(lv_has_impl) = xsdbool( sy-subrc = 0 ).
      IF lv_ginact IS INITIAL AND lv_has_impl = abap_false.
        out->write( |ERROR PPF action { lv_gact } is active and { lv_gimp } is not implemented: with the profile every document version would trigger it| ). lv_ok = abap_false.
      ELSEIF lv_ginact IS NOT INITIAL.
        out->write( |INFO PPF action { lv_gact } is inactive: the profile has no effect until it is activated with its condition { lv_gimp }| ).
      ELSE.
        out->write( |OK PPF action { lv_gact } active with { lv_gimp } implemented| ).
      ENDIF.
    ENDIF.
` : ''}
    DATA: lt_header TYPE STANDARD TABLE OF vimdesc, lt_namtab TYPE STANDARD TABLE OF vimnamtab,
          lt_sellist TYPE STANDARD TABLE OF vimsellist, lt_excl TYPE STANDARD TABLE OF vimexclfun,
          lt_corr TYPE STANDARD TABLE OF e071k, lt_ix TYPE STANDARD TABLE OF vimmodix.
    CALL FUNCTION 'VIEW_GET_DDIC_INFO'
      EXPORTING viewname = lv_view
      TABLES x_header = lt_header x_namtab = lt_namtab sellist = lt_sellist
      EXCEPTIONS no_tvdir_entry = 1 table_not_found = 2 OTHERS = 3.
    IF sy-subrc <> 0. out->write( |ERROR VIEW_GET_DDIC_INFO { lv_view } sy-subrc { sy-subrc }| ). RETURN. ENDIF.
    READ TABLE lt_header INTO DATA(ls_header) INDEX 1.
    IF ls_header-bastab IS NOT INITIAL AND ls_header-texttbexst IS NOT INITIAL.
      out->write( |STOP { lv_view } keeps its texts in a separate text table: not supported by Auto Config| ). RETURN.
    ENDIF.

    " Total and extract lines: the view's fields, then the action and mark flags of view maintenance.
    DATA lo_type TYPE REF TO cl_abap_typedescr.
    cl_abap_typedescr=>describe_by_name( EXPORTING p_name = lv_view RECEIVING p_descr_ref = lo_type EXCEPTIONS type_not_found = 1 OTHERS = 2 ).
    IF sy-subrc <> 0 OR lo_type->kind <> cl_abap_typedescr=>kind_struct. out->write( |ERROR no structure for { lv_view }| ). RETURN. ENDIF.
    DATA(lo_view) = CAST cl_abap_structdescr( lo_type ).
    DATA(lt_comp) = lo_view->get_components( ).
    APPEND VALUE #( name = 'ARENA_VIM_ACTION' type = cl_abap_elemdescr=>get_c( 1 ) ) TO lt_comp.
    APPEND VALUE #( name = 'ARENA_VIM_MARK' type = cl_abap_elemdescr=>get_c( 1 ) ) TO lt_comp.
    DATA(lo_tab) = cl_abap_tabledescr=>create( cl_abap_structdescr=>create( lt_comp ) ).
    DATA: lr_total TYPE REF TO data, lr_extract TYPE REF TO data.
    CREATE DATA lr_total TYPE HANDLE lo_tab.
    CREATE DATA lr_extract TYPE HANDLE lo_tab.
    FIELD-SYMBOLS: <lt_total> TYPE STANDARD TABLE, <lt_extract> TYPE STANDARD TABLE,
                   <ls_row> TYPE any, <lv_key> TYPE any, <lv_fld> TYPE any.
    ASSIGN lr_total->* TO <lt_total>.
    ASSIGN lr_extract->* TO <lt_extract>.

    DATA(lv_vact) = COND char1( WHEN lv_simulate = abap_true OR lv_ok = abap_false OR lv_tr_create = abap_true THEN 'S' ELSE 'U' ).
    CALL FUNCTION 'VIEW_MAINTENANCE_LOW_LEVEL'
      EXPORTING corr_number = lv_tr fcode = 'READ' view_action = lv_vact view_name = lv_view
      TABLES corr_keytab = lt_corr dba_sellist = lt_sellist dpl_sellist = lt_sellist excl_cua_funct = lt_excl
             extract = <lt_extract> total = <lt_total> x_header = lt_header x_namtab = lt_namtab
      EXCEPTIONS missing_corr_number = 1 no_value_for_subset_ident = 2 function_not_found = 3 saving_correction_failed = 4 OTHERS = 5.
    IF sy-subrc <> 0.
      out->write( |ERROR reading { lv_view } with view maintenance: sy-subrc { sy-subrc } { sy-msgid } { sy-msgno } { sy-msgv1 } { sy-msgv2 }| ). RETURN.
    ENDIF.
    out->write( |OK read { lines( <lt_total> ) } rows of { lv_view } with view maintenance| ).

    DATA lv_changes TYPE i.
    LOOP AT lt_keys INTO DATA(lv_k).
      DATA(lv_found) = abap_false.
      LOOP AT <lt_total> ASSIGNING <ls_row>.
        DATA(lv_tix) = sy-tabix.
        ASSIGN COMPONENT lv_keyf OF STRUCTURE <ls_row> TO <lv_key>.
        IF sy-subrc <> 0. out->write( |ERROR key field { lv_keyf } is not in { lv_view }| ). RETURN. ENDIF.
        IF CONV string( <lv_key> ) <> lv_k. CONTINUE. ENDIF.
        lv_found = abap_true.
        DATA(lv_row_changed) = abap_false.
        LOOP AT lt_set INTO DATA(ls_set).
          ASSIGN COMPONENT ls_set-field OF STRUCTURE <ls_row> TO <lv_fld>.
          IF sy-subrc <> 0. out->write( |ERROR field { ls_set-field } is not in { lv_view }| ). RETURN. ENDIF.
          DATA(lv_cur) = CONV string( <lv_fld> ).
          IF lv_cur = ls_set-value.
            out->write( |SAME { lv_k } { ls_set-field } = '{ lv_cur }'| ).
          ELSE.
            out->write( |DIFF { lv_k } { ls_set-field } '{ lv_cur }' -> '{ ls_set-value }'| ).
            IF lv_simulate = abap_false AND lv_ok = abap_true. <lv_fld> = ls_set-value. ENDIF.
            lv_row_changed = abap_true.
          ENDIF.
        ENDLOOP.
        IF lv_row_changed = abap_true.
          lv_changes = lv_changes + 1.
          APPEND VALUE #( tot_index = lv_tix action = 'UPD' ) TO lt_ix.
        ENDIF.
        EXIT.
      ENDLOOP.
      IF lv_found = abap_false. out->write( |ERROR row { lv_k } not found in { lv_view } (Auto Config does not create rows)| ). lv_ok = abap_false. ENDIF.
    ENDLOOP.

    IF lv_changes = 0 AND lv_ok = abap_true.
      out->write( |EXISTS all { lines( lt_keys ) } rows of { lv_view } already have the values| ). RETURN.
    ENDIF.
    IF lv_ok = abap_false. out->write( 'STOP: fix the errors above' ). RETURN. ENDIF.
    IF lv_simulate = abap_true.
      out->write( |SIMULATION OK: would update { lv_changes } rows of { lv_view } in { COND string( WHEN lv_tr_create = abap_true THEN |a new customizing request "{ lv_trtext }"| ELSE CONV string( lv_tr ) ) }| ). RETURN.
    ENDIF.

    IF lv_tr_create = abap_true.
      DATA: ls_req TYPE trwbo_request_header, lt_tasks TYPE trwbo_request_headers.
      DATA(lt_users) = VALUE scts_users( ( user = sy-uname type = 'Q' ) ).
      CALL FUNCTION 'TR_INSERT_REQUEST_WITH_TASKS'
        EXPORTING iv_type = 'W' iv_text = lv_trtext iv_owner = sy-uname it_users = lt_users
        IMPORTING es_request_header = ls_req et_task_headers = lt_tasks
        EXCEPTIONS insert_failed = 1 enqueue_failed = 2 OTHERS = 3.
      IF sy-subrc <> 0 OR ls_req-trkorr IS INITIAL.
        out->write( |ERROR creating the customizing request: sy-subrc { sy-subrc } { sy-msgid } { sy-msgno } { sy-msgv1 } { sy-msgv2 }| ). ROLLBACK WORK. RETURN.
      ENDIF.
      COMMIT WORK AND WAIT.
      lv_tr = ls_req-trkorr.
      out->write( |CUSTOMIZING_REQUEST { lv_tr } created ("{ lv_trtext }", { lines( lt_tasks ) } task)| ).
      " The view was read without a request: read it again for the update, in the new request.
      CLEAR: <lt_total>, <lt_extract>, lt_corr.
      CALL FUNCTION 'VIEW_MAINTENANCE_LOW_LEVEL'
        EXPORTING corr_number = lv_tr fcode = 'READ' view_action = 'U' view_name = lv_view
        TABLES corr_keytab = lt_corr dba_sellist = lt_sellist dpl_sellist = lt_sellist excl_cua_funct = lt_excl
               extract = <lt_extract> total = <lt_total> x_header = lt_header x_namtab = lt_namtab
        EXCEPTIONS missing_corr_number = 1 no_value_for_subset_ident = 2 function_not_found = 3 saving_correction_failed = 4 OTHERS = 5.
      IF sy-subrc <> 0. out->write( |ERROR reading { lv_view } again: sy-subrc { sy-subrc }| ). RETURN. ENDIF.
      LOOP AT lt_ix INTO DATA(ls_ix).
        READ TABLE <lt_total> ASSIGNING <ls_row> INDEX ls_ix-tot_index.
        IF sy-subrc <> 0. out->write( 'ERROR the view changed while running: simulate again' ). RETURN. ENDIF.
        LOOP AT lt_set INTO ls_set.
          ASSIGN COMPONENT ls_set-field OF STRUCTURE <ls_row> TO <lv_fld>.
          <lv_fld> = ls_set-value.
        ENDLOOP.
      ENDLOOP.
    ENDIF.

    DATA: ls_res TYPE vimmodres, lv_upd TYPE c LENGTH 1, ls_msg TYPE vimty_message.
    CALL FUNCTION 'VIEW_MAINTENANCE_NO_DIALOG'
      EXPORTING action = 'EDIT' view_name = lv_view corr_number = lv_tr
      IMPORTING update_required = lv_upd results = ls_res last_logged_message = ls_msg
      TABLES corr_keytab = lt_corr dba_sellist = lt_sellist dpl_sellist = lt_sellist extract = <lt_extract> total = <lt_total>
             x_header = lt_header x_namtab = lt_namtab ix_to_modify = lt_ix
      EXCEPTIONS missing_corr_number = 1 OTHERS = 2.
    IF sy-subrc <> 0. out->write( |ERROR view maintenance EDIT sy-subrc { sy-subrc } { sy-msgid } { sy-msgno } { sy-msgv1 }| ). ROLLBACK WORK. RETURN. ENDIF.
    out->write( |INFO EDIT update required '{ lv_upd }'| ).
    CALL FUNCTION 'VIEW_MAINTENANCE_NO_DIALOG'
      EXPORTING action = 'SAVE' view_name = lv_view corr_number = lv_tr
      IMPORTING update_required = lv_upd results = ls_res last_logged_message = ls_msg
      TABLES corr_keytab = lt_corr dba_sellist = lt_sellist dpl_sellist = lt_sellist extract = <lt_extract> total = <lt_total>
             x_header = lt_header x_namtab = lt_namtab ix_to_modify = lt_ix
      EXCEPTIONS missing_corr_number = 1 OTHERS = 2.
    IF sy-subrc <> 0. out->write( |ERROR view maintenance SAVE sy-subrc { sy-subrc } { sy-msgid } { sy-msgno } { sy-msgv1 }| ). ROLLBACK WORK. RETURN. ENDIF.
    COMMIT WORK AND WAIT.

    " Read back from the base table and the transport.
    DATA lv_where TYPE string.
    DATA lr_db TYPE REF TO data.
    FIELD-SYMBOLS <ls_db> TYPE any.
    CREATE DATA lr_db TYPE (lv_table).
    ASSIGN lr_db->* TO <ls_db>.
    DATA lv_bad TYPE i.
    LOOP AT lt_keys INTO lv_k.
      lv_where = |{ lv_keyf } = @lv_k|.
      SELECT SINGLE * FROM (lv_table) WHERE (lv_where) INTO @<ls_db>.
      IF sy-subrc <> 0. out->write( |ERROR after save { lv_k } not in { lv_table }| ). lv_bad = lv_bad + 1. CONTINUE. ENDIF.
      ASSIGN <ls_db> TO <ls_row>.
      ASSIGN COMPONENT lv_keyf OF STRUCTURE <ls_row> TO <lv_key>.
      LOOP AT lt_set INTO ls_set.
        ASSIGN COMPONENT ls_set-field OF STRUCTURE <ls_row> TO <lv_fld>.
        IF sy-subrc = 0 AND CONV string( <lv_fld> ) <> ls_set-value. lv_bad = lv_bad + 1.
          out->write( |ERROR after save { <lv_key> } { ls_set-field } = '{ <lv_fld> }'| ). ENDIF.
      ENDLOOP.
    ENDLOOP.
    IF lv_bad = 0. out->write( |UPDATED { lv_changes } rows of { lv_view } ({ lv_table }) verified in the database| ). ENDIF.
    SELECT COUNT(*) FROM e071k WHERE trkorr IN ( SELECT trkorr FROM e070 WHERE strkorr = @lv_tr ) AND mastername = @lv_view INTO @DATA(lv_nk).
    SELECT COUNT(*) FROM e071k WHERE trkorr = @lv_tr AND mastername = @lv_view INTO @DATA(lv_nk2).
    out->write( |TRANSPORT { lv_tr }: { lv_nk + lv_nk2 } key entries for { lv_view }| ).
  ENDMETHOD.
ENDCLASS.
`;
}

// ── Third kind: check of a classic BAdI implementation (SE19) ───────────────────────────────────────────────────────
// SAP has no API to create classic BAdI implementations without the SE19 screens (SXO_IMPL_SAVE relies on the
// dialog's state and its filter-value control), so they are created by hand following the guide. Auto Config only
// verifies them: implementation active, interface and class, filter value, package and transport. It never writes.

export function isBadiCheckObject(spec) {
  return !!(spec?.autoCfgBadi?.impl);
}

export function badiCheckPlan(spec, { pkg = '', transport = '' } = {}) {
  const b = spec?.autoCfgBadi ?? {};
  const up = s => String(s ?? '').trim().toUpperCase();
  return {
    impl: up(b.impl), exit: up(b.exit), iface: up(b.interface), cls: up(b.cls),
    filter: up(b.filter), filterTable: up(b.filterTable),
    pkg: up(b.pkg || pkg), transport: up(b.transport || transport),
  };
}

export function badiCheckPlanProblems(p) {
  const out = [];
  if (!/^[YZ][A-Z0-9_]{1,19}$/.test(p.impl)) out.push('implementation name');
  if (!p.exit) out.push('BAdI definition');
  if (!p.iface || !p.cls) out.push('interface and class');
  if (!p.filter || !p.filterTable) out.push('filter value');
  return out;
}

/** Source of ZCL_ARENA_AUTOCFG that verifies a classic BAdI implementation (read-only). */
export function badiCheckClassSource(p, { caseRef = '' } = {}) {
  return `CLASS zcl_arena_autocfg DEFINITION PUBLIC FINAL CREATE PUBLIC.
  " Arena Auto Config helper: local class ($TMP), rewritten on every run, never transported.
  PUBLIC SECTION.
    INTERFACES if_oo_adt_classrun.
ENDCLASS.

CLASS zcl_arena_autocfg IMPLEMENTATION.
  METHOD if_oo_adt_classrun~main.
    " ${abapStr(caseRef)} · classic BAdI implementation ${p.impl} · verify (read-only)
    DATA lv_impl  TYPE c LENGTH 20 VALUE '${abapStr(p.impl)}'.
    DATA lv_exit  TYPE c LENGTH 20 VALUE '${abapStr(p.exit)}'.
    DATA lv_iface TYPE seoclsname VALUE '${abapStr(p.iface)}'.
    DATA lv_cls   TYPE seoclsname VALUE '${abapStr(p.cls)}'.
    DATA lv_flt   TYPE c LENGTH 30 VALUE '${abapStr(p.filter)}'.
    DATA lv_ftab  TYPE tabname VALUE '${abapStr(p.filterTable)}'.
    DATA lv_pkg   TYPE devclass VALUE '${abapStr(p.pkg)}'.
    DATA lv_tr    TYPE trkorr VALUE '${abapStr(p.transport)}'.
    DATA lv_miss  TYPE i.

    out->write( |ARENA AUTO CONFIG · SE19 { lv_impl } ({ lv_exit }) · VERIFICAR · { sy-sysid }/{ sy-mandt } · { sy-uname }| ).

    " Prerequisites: the class implements the BAdI interface; the filter value exists.
    SELECT SINGLE clsname FROM seometarel WHERE clsname = @lv_cls AND refclsname = @lv_iface AND reltype = '1' INTO @DATA(lv_rel).
    IF sy-subrc = 0. out->write( |OK class { lv_cls } implements { lv_iface }| ).
    ELSE. out->write( |MISSING class { lv_cls } does not implement { lv_iface }| ). lv_miss = lv_miss + 1. ENDIF.
    DATA lv_where TYPE string.
    DATA lv_fv TYPE c LENGTH 30.
    lv_where = |FLTVAL = @lv_flt|.
    TRY.
        SELECT SINGLE fltval FROM (lv_ftab) WHERE (lv_where) INTO @lv_fv.
        IF sy-subrc = 0. out->write( |OK filter value { lv_flt } exists ({ lv_ftab })| ).
        ELSE. out->write( |MISSING filter value { lv_flt } ({ lv_ftab }): create it in SE19, Filter tab, new value| ). lv_miss = lv_miss + 1. ENDIF.
      CATCH cx_root INTO DATA(lx_f).
        out->write( |ERROR reading { lv_ftab }: { lx_f->get_text( ) }| ). lv_miss = lv_miss + 1.
    ENDTRY.

    " The implementation.
    SELECT SINGLE imp_name, active FROM sxc_attr WHERE imp_name = @lv_impl INTO @DATA(ls_attr).
    IF sy-subrc <> 0.
      out->write( |MISSING implementation { lv_impl } does not exist (SE19, classic implementation of { lv_exit })| ).
      out->write( |NOT_READY { lv_impl }: { lv_miss + 1 } item(s) missing| ). RETURN.
    ENDIF.
    IF ls_attr-active = 'X'. out->write( |OK implementation { lv_impl } exists and is active| ).
    ELSE. out->write( |MISSING implementation { lv_impl } exists but is not active| ). lv_miss = lv_miss + 1. ENDIF.

    SELECT exit_name, flt_val FROM sxc_exit WHERE imp_name = @lv_impl INTO TABLE @DATA(lt_exit).
    IF NOT line_exists( lt_exit[ exit_name = lv_exit ] ).
      out->write( |MISSING { lv_impl } does not implement { lv_exit }| ). lv_miss = lv_miss + 1.
    ELSE.
      out->write( |OK { lv_impl } implements { lv_exit }| ).
      DATA(lv_has_flt) = abap_false.
      LOOP AT lt_exit INTO DATA(ls_exit) WHERE exit_name = lv_exit.
        IF ls_exit-flt_val CS lv_flt. lv_has_flt = abap_true. ENDIF.
        out->write( |INFO filter value of { lv_impl }: '{ ls_exit-flt_val }'| ).
      ENDLOOP.
      IF lv_has_flt = abap_true. out->write( |OK filter value { lv_flt } assigned| ).
      ELSE. out->write( |MISSING filter value { lv_flt } is not assigned to { lv_impl }| ). lv_miss = lv_miss + 1. ENDIF.
    ENDIF.

    SELECT SINGLE imp_class, inter_name FROM sxc_class WHERE imp_name = @lv_impl INTO @DATA(ls_cls).
    IF sy-subrc = 0 AND ls_cls-imp_class = lv_cls. out->write( |OK implementing class { ls_cls-imp_class }| ).
    ELSE. out->write( |MISSING implementing class is '{ ls_cls-imp_class }', expected { lv_cls }| ). lv_miss = lv_miss + 1. ENDIF.

    SELECT SINGLE devclass FROM tadir WHERE pgmid = 'R3TR' AND object = 'SXCI' AND obj_name = @lv_impl INTO @DATA(lv_dc).
    IF lv_pkg IS INITIAL. out->write( |INFO package { lv_dc }| ).
    ELSEIF lv_dc = lv_pkg. out->write( |OK package { lv_dc }| ).
    ELSE. out->write( |MISSING package is '{ lv_dc }', expected { lv_pkg }| ). lv_miss = lv_miss + 1. ENDIF.

    SELECT e~trkorr FROM e071 AS e INNER JOIN e070 AS h ON h~trkorr = e~trkorr
      WHERE e~pgmid = 'R3TR' AND e~object = 'SXCI' AND e~obj_name = @lv_impl INTO TABLE @DATA(lt_tr).
    DATA(lv_in_tr) = abap_false.
    DATA lv_parent TYPE trkorr.
    LOOP AT lt_tr INTO DATA(ls_tr).
      CLEAR lv_parent.
      SELECT SINGLE strkorr FROM e070 WHERE trkorr = @ls_tr-trkorr INTO @lv_parent.
      IF ls_tr-trkorr = lv_tr OR lv_parent = lv_tr. lv_in_tr = abap_true. ENDIF.
      out->write( |INFO transport entry { ls_tr-trkorr }{ COND string( WHEN lv_parent IS NOT INITIAL THEN | (request { lv_parent })| ) }| ).
    ENDLOOP.
    IF lv_tr IS INITIAL. out->write( 'INFO no transport given to compare' ).
    ELSEIF lv_in_tr = abap_true. out->write( |OK in transport { lv_tr }| ).
    ELSE. out->write( |MISSING not in transport { lv_tr }| ). lv_miss = lv_miss + 1. ENDIF.

    IF lv_miss = 0. out->write( |VERIFIED { lv_impl } active for { lv_exit } with { lv_cls }, filter { lv_flt }, { lv_dc } / { lv_tr }| ).
    ELSE. out->write( |NOT_READY { lv_impl }: { lv_miss } item(s) missing| ). ENDIF.
  ENDMETHOD.
ENDCLASS.
`;
}
