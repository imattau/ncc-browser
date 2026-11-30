//! Best-effort, fire-and-forget IndexedDB mirror. Every call here is a
//! durability side-channel for the in-memory store in `lib.rs`, never the
//! path a `StorageProvider` read/write goes through — see the module doc in
//! `lib.rs` for why a synchronous trait method cannot await IndexedDB
//! directly. Errors are logged to the console and otherwise swallowed: a
//! failed mirror write must not fail the (already-committed, in-memory)
//! storage call that triggered it.

use js_sys::Promise;
use wasm_bindgen::prelude::*;
use wasm_bindgen::JsCast;
use wasm_bindgen_futures::JsFuture;
use web_sys::{IdbCursorWithValue, IdbDatabase, IdbRequest, IdbTransactionMode};

const DB_NAME: &str = "marmot-wasm-stub";
// Bumped from 1: the schema gained every store in `crate::MIRRORED_STORES`
// beyond the original three (groups/messages/rosters). `onupgradeneeded`
// only fires when a browser's already-open database is at a lower version
// than this one, so this bump is load-bearing, not cosmetic — without it, a
// profile with an existing v1 database would never get the new object
// stores created, and every `mirror_put`/`get_all` on one of them would
// throw "object store not found" at runtime. Bump again, every time
// `MIRRORED_STORES` gains an entry.
const DB_VERSION: u32 = 3;

/// Wrap an `IdbRequest`'s onsuccess/onerror callbacks as a `Promise`, since
/// web-sys does not do this for us the way it does for fetch.
fn request_to_promise(request: IdbRequest) -> Promise {
    Promise::new(&mut |resolve, reject| {
        let success_request = request.clone();
        let onsuccess = Closure::once(Box::new(move |_event: web_sys::Event| {
            let result = success_request.result().unwrap_or(JsValue::NULL);
            let _ = resolve.call1(&JsValue::NULL, &result);
        }));
        request.set_onsuccess(Some(onsuccess.as_ref().unchecked_ref()));
        onsuccess.forget();

        let error_request = request.clone();
        let onerror = Closure::once(Box::new(move |_event: web_sys::Event| {
            let error = error_request
                .error()
                .ok()
                .flatten()
                .map(JsValue::from)
                .unwrap_or(JsValue::NULL);
            let _ = reject.call1(&JsValue::NULL, &error);
        }));
        request.set_onerror(Some(onerror.as_ref().unchecked_ref()));
        onerror.forget();
    })
}

async fn open_db(namespace: &str) -> Result<IdbDatabase, JsValue> {
    let window = web_sys::window().ok_or_else(|| JsValue::from_str("no window"))?;
    let factory = window
        .indexed_db()?
        .ok_or_else(|| JsValue::from_str("indexedDB unavailable"))?;
    let database_name = if namespace.is_empty() {
        DB_NAME.to_owned()
    } else {
        format!("{DB_NAME}-{namespace}")
    };
    let open_request = factory.open_with_u32(&database_name, DB_VERSION)?;

    let upgrade_target = open_request.clone();
    let onupgradeneeded = Closure::once(Box::new(move |_event: web_sys::Event| {
        if let Ok(result) = upgrade_target.result() {
            if let Ok(db) = result.dyn_into::<IdbDatabase>() {
                // Single source of truth with `hydrate`/`hydrate_from_rows`:
                // every store either of them touches is listed once, here.
                for store in crate::MIRRORED_STORES {
                    if !db.object_store_names().contains(store) {
                        let _ = db.create_object_store(store);
                    }
                }
            }
        }
    }));
    open_request.set_onupgradeneeded(Some(onupgradeneeded.as_ref().unchecked_ref()));
    onupgradeneeded.forget();

    let request: IdbRequest = open_request.into();
    let db_value = JsFuture::from(request_to_promise(request)).await?;
    db_value.dyn_into::<IdbDatabase>()
}

async fn put(namespace: &str, store: &str, key: Vec<u8>, value: Vec<u8>) -> Result<(), JsValue> {
    let db = open_db(namespace).await?;
    let transaction = db.transaction_with_str_and_mode(store, IdbTransactionMode::Readwrite)?;
    let object_store = transaction.object_store(store)?;
    let key_array = js_sys::Uint8Array::from(key.as_slice());
    let value_array = js_sys::Uint8Array::from(value.as_slice());
    let request = object_store.put_with_key(&value_array, &key_array)?;
    JsFuture::from(request_to_promise(request)).await?;
    db.close();
    Ok(())
}

async fn delete(namespace: &str, store: &str, key: Vec<u8>) -> Result<(), JsValue> {
    let db = open_db(namespace).await?;
    let transaction = db.transaction_with_str_and_mode(store, IdbTransactionMode::Readwrite)?;
    let object_store = transaction.object_store(store)?;
    let key_array = js_sys::Uint8Array::from(key.as_slice());
    let request = object_store.delete(&key_array)?;
    JsFuture::from(request_to_promise(request)).await?;
    db.close();
    Ok(())
}

/// All `(key, value)` rows of `store`, read via a cursor since `IDBObjectStore`
/// has no single call that returns keys and values already paired. Each loop
/// iteration reattaches `onsuccess`/`onerror` to the *same* `IdbRequest`
/// before calling `continue_()` — a cursor fires repeated success events on
/// one request object, unlike every other IndexedDB call here, which gets a
/// fresh request per operation.
///
/// Known limitation, acceptable for this stub: each iteration's
/// `Closure::once(..).forget()` leaks that closure's memory (a `forget`ed
/// `once` closure frees itself after it fires exactly once, but the
/// `Promise`'s executor closure that captured it is never dropped). Fine for
/// a bounded hydration pass at startup; not fine inside a hot per-message
/// loop — a production version should reuse one `Closure` across iterations.
pub async fn get_all(namespace: &str, store: &str) -> Result<Vec<(Vec<u8>, Vec<u8>)>, JsValue> {
    let db = open_db(namespace).await?;
    let transaction = db.transaction_with_str_and_mode(store, IdbTransactionMode::Readonly)?;
    let object_store = transaction.object_store(store)?;
    let request = object_store.open_cursor()?;

    let mut results = Vec::new();
    let mut cursor_value = JsFuture::from(request_to_promise(request.clone())).await?;
    while !cursor_value.is_null() {
        let cursor: IdbCursorWithValue = cursor_value.clone().dyn_into()?;
        let key: js_sys::Uint8Array = cursor.key()?.dyn_into()?;
        let value: js_sys::Uint8Array = cursor.value()?.dyn_into()?;
        results.push((key.to_vec(), value.to_vec()));

        // Must be set up before `continue_()`, not after: the success event
        // for this step can fire before we'd otherwise be listening.
        let next = request_to_promise(request.clone());
        cursor.continue_()?;
        cursor_value = JsFuture::from(next).await?;
    }
    db.close();
    Ok(results)
}

pub fn mirror_put(namespace: String, store: &'static str, key: Vec<u8>, value: Vec<u8>) {
    wasm_bindgen_futures::spawn_local(async move {
        if let Err(error) = put(&namespace, store, key, value).await {
            web_sys::console::error_2(&JsValue::from_str("idb mirror_put failed"), &error);
        }
    });
}

pub fn mirror_delete(namespace: String, store: &'static str, key: Vec<u8>) {
    wasm_bindgen_futures::spawn_local(async move {
        if let Err(error) = delete(&namespace, store, key).await {
            web_sys::console::error_2(&JsValue::from_str("idb mirror_delete failed"), &error);
        }
    });
}
