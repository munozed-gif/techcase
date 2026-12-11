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
  if (/^CREATED /m.test(t)) return 'created';
  if (/^EXISTS /m.test(t)) return 'exists';
  if (/^SIMULATION OK/m.test(t)) return 'simulated';
  if (/^(ERROR|STOP)/m.test(t)) return 'error';
  return 'unknown';
}
