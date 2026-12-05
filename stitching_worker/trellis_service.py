#!/usr/bin/env python3
"""
trellis_service.py - TRELLIS 3D Generation Service via Hugging Face Spaces
==========================================================================
Nhan duong dan anh tu CLI arg, goi TRELLIS Space qua gradio_client,
tai ve file .glb va luu vao duong dan dau ra chi dinh.

Cach dung:
    python trellis_service.py --image <input_image_path> --output <output_glb_path>

Output (stdout JSON):
    {"success": true, "glb_path": "/path/to/output.glb", "size_bytes": 123456}
    hoac
    {"success": false, "error": "Chi tiet loi..."}

Cai dat packages:
    pip install gradio_client>=1.3.0 pillow requests
"""

import sys
import os
import json
import shutil
import argparse
import time
from pathlib import Path

import tempfile

# ---------------------------------------------------------------------------
# PATCH HTTPX TIMEOUT
# Gradio_client mac dinh dung httpx timeout=5.0s, rat de bi ReadTimeout khi
# upload anh hoac cho Hugging Face Space phan hoi. Tang len 300s.
# ---------------------------------------------------------------------------
try:
    import httpx
    HTTPX_TIMEOUT = httpx.Timeout(300.0, connect=60.0, read=300.0, write=300.0)

    _orig_client_init = httpx.Client.__init__
    def _patched_client_init(self, *args, **kwargs):
        kwargs.setdefault("timeout", HTTPX_TIMEOUT)
        return _orig_client_init(self, *args, **kwargs)
    httpx.Client.__init__ = _patched_client_init

    _orig_post = httpx.post
    def _patched_post(*args, **kwargs):
        kwargs.setdefault("timeout", HTTPX_TIMEOUT)
        return _orig_post(*args, **kwargs)
    httpx.post = _patched_post

    _orig_get = httpx.get
    def _patched_get(*args, **kwargs):
        kwargs.setdefault("timeout", HTTPX_TIMEOUT)
        return _orig_get(*args, **kwargs)
    httpx.get = _patched_get

    _orig_request = httpx.request
    def _patched_request(*args, **kwargs):
        kwargs.setdefault("timeout", HTTPX_TIMEOUT)
        return _orig_request(*args, **kwargs)
    httpx.request = _patched_request
except Exception:
    pass

# ---------------------------------------------------------------------------
# CONFIGURATION
# ---------------------------------------------------------------------------
TRELLIS_SPACES = [
    "trellis-community/TRELLIS",
]


def log(msg: str):
    """In log ra stderr (khong lan vao JSON stdout cho Node.js doc)"""
    print(f"[TRELLIS Service] {msg}", file=sys.stderr, flush=True)


# Doc HuggingFace Access Token tu bien moi truong ACCCESS_TOKEN_HUGE_SPACE
# Token chi co quyen read - du de goi public Space API, khong can write
HF_TOKEN = (
    os.environ.get("ACCCESS_TOKEN_HUGE_SPACE") or
    os.environ.get("HF_TOKEN") or
    None
)

if HF_TOKEN:
    os.environ["HF_TOKEN"] = HF_TOKEN
    os.environ["HUGGING_FACE_HUB_TOKEN"] = HF_TOKEN
    log(f"[OK] Da tim thay HuggingFace token (ACCCESS_TOKEN_HUGE_SPACE), do dai: {len(HF_TOKEN)} ky tu")
else:
    log("[WARN] Khong tim thay HuggingFace token, se goi anonymous (co the bi rate-limit)")

TRELLIS_TIMEOUT = int(os.environ.get("TRELLIS_TIMEOUT", "300"))


def prepare_optimized_image(image_path: str) -> str:
    """
    Kiem tra kich thuoc va phien ban kenh Alpha cua anh.
    Neu anh chua duoc tach nen (khong co alpha trong suot), tu dong dung rembg cuc bo
    de tach phong nen phong bao tang truoc khi gui len TRELLIS, tranh loi The upstream Gradio app exception.
    Dong thoi chuan hoa ve toi da 1024x1024.
    """
    try:
        from PIL import Image
        with Image.open(image_path) as orig_img:
            img = orig_img.copy()

            # Kiem tra xem anh da co kenh alpha trong suot thuc su chua
            has_alpha = False
            if img.mode == "RGBA":
                extrema = img.getextrema()
                if len(extrema) >= 4 and extrema[3][0] < 240:
                    has_alpha = True

            if not has_alpha:
                try:
                    log("Phat hien anh chua co nen trong suot, dang su dung rembg cuc bo tach nen...")
                    import rembg
                    session = rembg.new_session("u2netp")
                    img = rembg.remove(img.convert("RGB"), session=session)
                    log("[OK] Da tach phong nen thanh cong bang rembg cuc bo!")
                except Exception as re:
                    log(f"[WARN] rembg cuc bo bo qua ({re}), tiep tuc xu ly anh...")

            w, h = img.size
            if max(w, h) > 1024:
                scale = 1024.0 / max(w, h)
                new_w, new_h = max(1, int(w * scale)), max(1, int(h * scale))
                log(f"Toi uu hoa anh: {w}x{h} -> {new_w}x{new_h} de upload nhanh...")
                img = img.resize((new_w, new_h), Image.Resampling.LANCZOS)

            temp_opt_path = os.path.join(tempfile.gettempdir(), f"trellis_opt_{int(time.time())}_{os.path.splitext(os.path.basename(image_path))[0]}.png")
            img.save(temp_opt_path, format="PNG", optimize=True)
            log(f"[OK] Anh toi uu san sang cho TRELLIS: {temp_opt_path} ({os.path.getsize(temp_opt_path)/1024:.0f}KB)")
            return temp_opt_path
    except Exception as e:
        log(f"[WARN] Khong the toi uu hoa anh ({e}), su dung anh goc.")
        return image_path


def load_gradio_client():
    """Nap gradio_client, neu chua cai thi tu cai"""
    try:
        from gradio_client import Client, handle_file
        return Client, handle_file
    except ImportError:
        log("gradio_client chua duoc cai. Dang tu cai dat...")
        import subprocess
        subprocess.check_call([sys.executable, "-m", "pip", "install", "gradio_client>=1.3.0", "-q"])
        from gradio_client import Client, handle_file
        return Client, handle_file


def connect_to_trellis():
    """
    Thu ket noi lan luot cac Space TRELLIS.
    Tra ve (client, handle_file) khi thanh cong, raise Exception neu tat ca that bai.
    """
    Client, handle_file = load_gradio_client()
    last_error = None
    for space_id in TRELLIS_SPACES:
        # gradio_client >= 1.0 dung `token`, ban cu hon dung `hf_token`
        token_kwargs_list = []
        if HF_TOKEN:
            token_kwargs_list = [
                {"token": HF_TOKEN},      # gradio_client hien dai
                {"hf_token": HF_TOKEN},   # gradio_client cu hon
                {}                        # anonymous
            ]
        else:
            token_kwargs_list = [{}]

        try:
            import httpx
            httpx._config.DEFAULT_TIMEOUT_CONFIG = httpx.Timeout(300.0, connect=30.0)
        except Exception:
            pass

        for token_kwargs in token_kwargs_list:
            try:
                log(f"Dang ket noi toi Space: {space_id} (kwargs: {list(token_kwargs.keys())})...")
                try:
                    client = Client(space_id, httpx_kwargs={"timeout": 300.0}, **token_kwargs)
                except TypeError:
                    client = Client(space_id, **token_kwargs)
                log(f"[OK] Ket noi thanh cong toi {space_id}")
                return client, handle_file
            except TypeError as te:
                log(f"[WARN] Tham so {list(token_kwargs.keys())} khong phu hop ({te}), thu tuy chon tiep theo...")
                continue
            except Exception as e:
                log(f"[FAIL] Khong ket noi duoc toi {space_id}: {e}")
                last_error = e
                break

    raise RuntimeError(
        f"Khong the ket noi toi bat ky TRELLIS Space nao. "
        f"Kiem tra ket noi mang hoac them HF_TOKEN. Loi cuoi: {last_error}"
    )


def generate_3d_with_trellis(image_path: str, output_glb_path: str, multiimage_paths: list = None) -> dict:
    """
    Goi TRELLIS Space qua gradio_client de tao mo hinh 3D tu anh:
      1. /start_session: Khoi tao thu muc phien tren server (tranh loi FileNotFoundError)
      2. /preprocess_image: Tach nen va chuan hoa anh sang RGBA vuong
      3. /generate_and_extract_glb: Tao mesh 3D va xuat file .glb hoan chinh
      (Ho tro multiimage_paths cho che do ghep da goc do Multi-view)
    """
    image_path = str(image_path)
    output_glb_path = str(output_glb_path)

    if not os.path.exists(image_path):
        return {"success": False, "error": f"Khong tim thay file anh: {image_path}"}

    try:
        client, handle_file = connect_to_trellis()
    except Exception as e:
        return {"success": False, "error": str(e)}

    try:
        log(f"Dang tao 3D tu anh: {os.path.basename(image_path)} ...")
        log(f"  Full path: {image_path}")
        log(f"  File ton tai: {os.path.exists(image_path)}")
        if os.path.exists(image_path):
            log(f"  File size: {os.path.getsize(image_path)} bytes")
        t0 = time.time()

        # Toi uu hoa anh de upload nhe hon (tranh timeout khi mang cham)
        working_image = prepare_optimized_image(image_path)

        # Buoc 1: Khoi tao session de server tao thu muc TMP_DIR/<session_hash>
        try:
            log("Buoc 1/3: Khoi tao phien lam viec tren Space (/start_session)...")
            client.predict(api_name="/start_session")
            log("[OK] Khoi tao session thanh cong.")
        except Exception as se:
            log(f"[WARN] /start_session: {se} (tiep tuc sang buoc sau)")

        # Buoc 2: Tien xu ly anh (tach nen, can chinh 512x512 RGBA)
        image_input_param = handle_file(working_image)
        try:
            log("Buoc 2/3: Tien xu ly tach nen va chuan hoa anh chinh (/preprocess_image)...")
            preprocessed = client.predict(
                image=handle_file(working_image),
                api_name="/preprocess_image"
            )
            log(f"[OK] Tien xu ly anh chinh thanh cong: {type(preprocessed).__name__}")
            if isinstance(preprocessed, dict) and preprocessed.get("path"):
                image_input_param = handle_file(preprocessed["path"])
            elif isinstance(preprocessed, str) and os.path.exists(preprocessed):
                image_input_param = handle_file(preprocessed)
            elif preprocessed:
                image_input_param = preprocessed
        except Exception as pe:
            log(f"[WARN] /preprocess_image gap loi ({pe}), su dung anh goc truc tiep...")
            image_input_param = handle_file(working_image)

        # Xu ly cac anh goc bo sung (Multi-view / Cac mat chup khac) neu co
        multi_handles = []
        if multiimage_paths and len(multiimage_paths) > 0:
            log(f"[Multi-View] Phat hien {len(multiimage_paths)} anh goc phu, dang tien xu ly cho che do ghep da goc do...")
            for idx, extra_path in enumerate(multiimage_paths):
                if not extra_path or not os.path.exists(extra_path):
                    log(f"[WARN] Khong tim thay anh goc phu #{idx+1}: {extra_path}, bo qua.")
                    continue
                try:
                    opt_extra = prepare_optimized_image(extra_path)
                    try:
                        prep_extra = client.predict(
                            image=handle_file(opt_extra),
                            api_name="/preprocess_image"
                        )
                        if isinstance(prep_extra, dict) and prep_extra.get("path"):
                            multi_handles.append({"image": handle_file(prep_extra["path"])})
                        elif isinstance(prep_extra, str) and os.path.exists(prep_extra):
                            multi_handles.append({"image": handle_file(prep_extra)})
                        else:
                            multi_handles.append({"image": handle_file(opt_extra)})
                        log(f"[Multi-View] Da tien xu ly thanh cong anh goc #{idx+1}")
                    except Exception as extra_pe:
                        log(f"[Multi-View] Tien xu ly anh goc #{idx+1} loi ({extra_pe}), su dung anh goc truc tiep")
                        multi_handles.append({"image": handle_file(opt_extra)})
                except Exception as ex_err:
                    log(f"[Multi-View] Loi chuan bi anh #{idx+1}: {ex_err}")

        # Buoc 3: Tao mo hinh 3D va trich xuat GLB
        mode_desc = f"Da goc do Multi-view ({1 + len(multi_handles)} anh)" if len(multi_handles) > 0 else "1 mat don (Single-view)"
        log(f"Buoc 3/3: Dang chay TRELLIS Inference & GLB Extraction [/generate_and_extract_glb] - Che do: {mode_desc}...")
        try:
            result = client.predict(
                image=image_input_param,
                multiimages=multi_handles if len(multi_handles) > 0 else [],
                seed=0,
                ss_guidance_strength=7.5,
                ss_sampling_steps=12,
                slat_guidance_strength=3.0,
                slat_sampling_steps=12,
                multiimage_algo="stochastic",
                mesh_simplify=0.95,
                texture_size=1024,
                api_name="/generate_and_extract_glb"
            )
        except Exception as inf_err:
            inf_err_str = str(inf_err)
            if any(k in inf_err_str.lower() for k in ["zerogpu", "quota", "exceeded", "429"]):
                log(f"[TRELLIS Service] ⚠️ Hugging Face ZeroGPU Quota Exceeded: {inf_err_str}")
                return {
                    "success": False,
                    "error": "Hết hạn mức ZeroGPU trên Hugging Face Spaces (Quota Exceeded). Vui lòng cập nhật HF_TOKEN hoặc đợi hồi phục hạn mức.",
                    "raw_error": inf_err_str
                }
            log(f"[WARN] Lan 1 tao GLB gap loi ({inf_err}), thu lai voi anh transparent truc tiep...")
            result = client.predict(
                image=handle_file(working_image),
                multiimages=[],
                seed=42,
                ss_guidance_strength=7.5,
                ss_sampling_steps=12,
                slat_guidance_strength=3.0,
                slat_sampling_steps=12,
                multiimage_algo="stochastic",
                mesh_simplify=0.95,
                texture_size=1024,
                api_name="/generate_and_extract_glb"
            )

        t1 = time.time()
        log(f"[OK] TRELLIS hoan tat sau {t1-t0:.1f}s. Result type: {type(result).__name__}")

        # Lay duong dan file .glb tu ket qua
        glb_source = None
        if isinstance(result, (list, tuple)):
            # Tim file .glb trong list ket qua (duyet nguoc vi download_glb o cuoi)
            for item in reversed(result):
                if isinstance(item, str) and item.endswith(".glb"):
                    glb_source = item
                    break
                elif isinstance(item, dict) and (str(item.get("path", "")).endswith(".glb") or str(item.get("value", "")).endswith(".glb")):
                    glb_source = item.get("path") or item.get("value")
                    break
            # Neu khong tim thay file co duoi .glb, lay phan tu cuoi cung
            if not glb_source and len(result) > 0:
                glb_source = result[-1]
        elif isinstance(result, str):
            glb_source = result
        elif isinstance(result, dict):
            glb_source = result.get("value") or result.get("path")

        if not glb_source:
            return {
                "success": False,
                "error": f"TRELLIS khong tra ve duong dan file GLB hop le. Output: {str(result)[:300]}"
            }

        # glb_source co the la dict (Gradio FileData) hoac string
        if isinstance(glb_source, dict):
            glb_file_path = glb_source.get("path") or glb_source.get("value", "")
        else:
            glb_file_path = str(glb_source)

        if not glb_file_path or not os.path.exists(glb_file_path):
            return {
                "success": False,
                "error": f"File GLB tam khong ton tai tren dia: {glb_file_path}"
            }

        # Copy file GLB -> output path
        output_dir = os.path.dirname(output_glb_path)
        if output_dir:
            os.makedirs(output_dir, exist_ok=True)

        shutil.copy2(glb_file_path, output_glb_path)
        file_size = os.path.getsize(output_glb_path)
        total_time = time.time() - t0

        log(f"[SUCCESS] Tao mo hinh 3D thanh cong! Size: {file_size/1024/1024:.2f}MB, Time: {total_time:.1f}s")

        return {
            "success": True,
            "glb_path": output_glb_path,
            "size_bytes": file_size,
            "generation_time_seconds": round(total_time, 1),
            "engine": "TRELLIS-image-large (Hugging Face Spaces)",
            "reconstruction_mode": "multiview" if len(multi_handles) > 0 else "single",
            "input_images_count": 1 + len(multi_handles)
        }

    except Exception as e:
        error_msg = str(e)
        if any(k in error_msg.lower() for k in ["zerogpu", "quota", "exceeded", "429"]):
            log(f"[TRELLIS Service] ⚠️ Hugging Face ZeroGPU Quota: {error_msg}")
            friendly = "Hết hạn mức ZeroGPU trên Hugging Face Spaces (Quota Exceeded). Vui lòng cập nhật HF_TOKEN hoặc đợi hồi phục hạn mức."
            return {"success": False, "error": friendly, "raw_error": error_msg}

        import traceback
        log(f"[ERROR] Loi trong qua trinh tao 3D: {error_msg}")
        log(f"[ERROR] Traceback:\n{traceback.format_exc()}")

        if "queue" in error_msg.lower() or "too many" in error_msg.lower():
            friendly = "Hang doi TRELLIS dang day. Vui long thu lai sau vai phut."
        elif "sleeping" in error_msg.lower() or "timeout" in error_msg.lower():
            friendly = "TRELLIS Space dang ngu hoac qua tai. Vui long thu lai sau."
        elif "rate" in error_msg.lower() or "429" in error_msg:
            friendly = "Da vuot gioi han request HuggingFace. Them HF_TOKEN de tang gioi han."
        elif "invalid" in error_msg.lower() or "image" in error_msg.lower():
            friendly = "Anh dau vao khong hop le hoac khong dung dinh dang."
        else:
            friendly = f"Loi TRELLIS: {error_msg}"

        return {"success": False, "error": friendly, "raw_error": error_msg}



def main():
    parser = argparse.ArgumentParser(description="TRELLIS 3D Generation Service")
    parser.add_argument("--image", required=True, help="Duong dan file anh dau vao")
    parser.add_argument("--output", required=True, help="Duong dan file .glb dau ra")
    parser.add_argument("--multiimages", nargs="*", default=[], help="Danh sach anh goc bo sung (Multi-view)")
    args = parser.parse_args()

    extra_images = []
    if args.multiimages:
        for item in args.multiimages:
            if "," in item:
                extra_images.extend([p.strip() for p in item.split(",") if p.strip()])
            elif item.strip():
                extra_images.append(item.strip())

    result = generate_3d_with_trellis(args.image, args.output, multiimage_paths=extra_images)

    # In ket qua JSON ra stdout de Node.js doc
    print(json.dumps(result, ensure_ascii=False))
    sys.exit(0 if result["success"] else 1)


if __name__ == "__main__":
    main()
