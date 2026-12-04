import sys
import json
import math
import cv2
import numpy as np


def resize_max(img, max_dim=720):
    h, w = img.shape[:2]
    scale = max_dim / float(max(h, w))
    if scale < 1.0:
        return cv2.resize(img, (int(w * scale), int(h * scale)), interpolation=cv2.INTER_AREA)
    return img


def verify_frame(curr_path: str, prev_path: str = None):
    img = cv2.imread(curr_path, cv2.IMREAD_COLOR)
    if img is None:
        return {
            "passed": False,
            "is_usable": False,
            "score": 0,
            "checks": {
                "sharpness": {"passed": False, "value": 0, "label": "Không đọc được ảnh"},
                "brightness": {"passed": False, "value": 0, "label": "Lỗi tệp ảnh"},
                "features": {"passed": False, "count": 0, "label": "Không có đặc trưng"},
            },
            "feedback": "Không thể đọc tệp ảnh hợp lệ. Vui lòng chọn ảnh JPG/PNG/WebP đúng định dạng.",
        }

    orig_h, orig_w = img.shape[:2]
    if min(orig_w, orig_h) < 320:
        return {
            "passed": False,
            "is_usable": False,
            "score": 20,
            "width": orig_w,
            "height": orig_h,
            "checks": {
                "sharpness": {"passed": False, "value": 0, "label": "Độ phân giải quá thấp"},
                "brightness": {"passed": True, "value": 120, "label": "Chưa kiểm tra"},
                "features": {"passed": False, "count": 0, "label": "Ảnh quá nhỏ"},
            },
            "feedback": f"Độ phân giải ảnh quá thấp ({orig_w}x{orig_h}), yêu cầu tối thiểu 320px.",
        }

    small = resize_max(img, 720)
    gray = cv2.cvtColor(small, cv2.COLOR_BGR2GRAY)

    # 1. Sharpness (Laplacian variance)
    lap_var = float(cv2.Laplacian(gray, cv2.CV_64F).var())
    sharp_ok = lap_var >= 18.0
    sharp_score = min(100, int(round(min(lap_var, 180.0) / 180.0 * 100)))

    # 2. Brightness (mean luminance)
    mean_luma = float(np.mean(gray))
    bright_ok = 20.0 <= mean_luma <= 245.0
    bright_label = (
        "Ánh sáng đạt chuẩn"
        if bright_ok
        else ("Ảnh quá tối" if mean_luma < 20.0 else "Ảnh bị cháy sáng")
    )

    # 3. SIFT features
    sift = cv2.SIFT_create(nfeatures=800)
    kps, descs = sift.detectAndCompute(gray, None)
    feat_count = len(kps) if kps is not None else 0
    feat_ok = feat_count >= 25 and descs is not None

    checks = {
        "sharpness": {
            "passed": sharp_ok,
            "value": round(lap_var, 1),
            "label": "Độ nét đạt chuẩn" if sharp_ok else "Ảnh bị mờ/nhòe",
        },
        "brightness": {
            "passed": bright_ok,
            "value": round(mean_luma, 1),
            "label": bright_label,
        },
        "features": {
            "passed": feat_ok,
            "count": feat_count,
            "label": "Góc phòng rõ nét" if feat_ok else "Thiếu chi tiết đặc trưng",
        },
    }

    reasons = []
    if not sharp_ok:
        reasons.append(f"ảnh quá mờ (độ nét {lap_var:.1f} < 18)")
    if not bright_ok:
        reasons.append(bright_label.lower())
    if not feat_ok:
        reasons.append(f"quá ít điểm đặc trưng ({feat_count} điểm)")

    # 4. Pairwise overlap & alignment check against previous frame
    overlap_ok = True
    if prev_path:
        prev_img = cv2.imread(prev_path, cv2.IMREAD_COLOR)
        if prev_img is not None:
            prev_small = resize_max(prev_img, 720)
            prev_gray = cv2.cvtColor(prev_small, cv2.COLOR_BGR2GRAY)
            kps_p, descs_p = sift.detectAndCompute(prev_gray, None)

            inliers = 0
            roll_deg = 0.0
            dy_ratio = 0.0

            if descs_p is not None and descs is not None and len(descs_p) >= 8 and len(descs) >= 8:
                bf = cv2.BFMatcher(cv2.NORM_L2)
                raw_matches = bf.knnMatch(descs_p, descs, k=2)
                good = []
                for pair in raw_matches:
                    if len(pair) == 2 and pair[0].distance < 0.75 * pair[1].distance:
                        good.append(pair[0])

                if len(good) >= 8:
                    pts_p = np.float32([kps_p[m.queryIdx].pt for m in good]).reshape(-1, 1, 2)
                    pts_c = np.float32([kps[m.trainIdx].pt for m in good]).reshape(-1, 1, 2)
                    M, mask = cv2.estimateAffinePartial2D(
                        pts_p, pts_c, method=cv2.RANSAC, ransacReprojThreshold=6.0
                    )
                    if M is not None and mask is not None:
                        inliers = int(mask.ravel().sum())
                        roll_deg = abs(math.degrees(math.atan2(float(M[1, 0]), float(M[0, 0]))))
                        dy_ratio = abs(float(M[1, 2])) / float(max(1, small.shape[0]))
                    else:
                        inliers = 0
                else:
                    inliers = len(good)

            if inliers < 10:
                overlap_ok = False
                overlap_label = f"Lệch góc / không khớp ảnh trước ({inliers} điểm)"
                reasons.append(
                    f"lệch góc hoặc không trùng khớp vùng giao thoa với ảnh trước (chỉ khớp {inliers} điểm)"
                )
            elif roll_deg > 20.0:
                overlap_ok = False
                overlap_label = f"Nghiêng trục quá mức ({roll_deg:.1f}°)"
                reasons.append(f"ảnh bị nghiêng trục {roll_deg:.1f}° so với ảnh trước")
            elif dy_ratio > 0.32:
                overlap_ok = False
                overlap_label = f"Lệch cao độ dọc ({dy_ratio*100:.0f}%)"
                reasons.append("ảnh bị lệch cao độ dọc quá mức so với ảnh trước")
            else:
                overlap_label = f"Liền mạch ({inliers} điểm khớp)"

            checks["overlap"] = {
                "passed": overlap_ok,
                "match_count": inliers,
                "roll_deg": round(roll_deg, 1),
                "dy_ratio": round(dy_ratio, 3),
                "label": overlap_label,
            }

    passed = sharp_ok and bright_ok and feat_ok and overlap_ok
    score = sharp_score if passed else max(15, min(65, sharp_score // 2))
    if not overlap_ok:
        score = min(score, 35)

    feedback = (
        f"Góc phòng đạt chuẩn ({orig_w}x{orig_h}), sẵn sàng ghép nối."
        if passed
        else "Ảnh không đạt chuẩn: " + "; ".join(reasons) + "."
    )

    return {
        "passed": passed,
        "is_usable": passed,
        "score": score,
        "width": orig_w,
        "height": orig_h,
        "checks": checks,
        "feedback": feedback,
    }


if __name__ == "__main__":
    if len(sys.argv) < 2:
        print(json.dumps({"passed": False, "is_usable": False, "score": 0, "feedback": "Thiếu đường dẫn ảnh"}))
        sys.exit(1)

    curr = sys.argv[1]
    prev = sys.argv[2] if len(sys.argv) >= 3 and sys.argv[2] else None
    try:
        result = verify_frame(curr, prev)
        print(json.dumps(result, ensure_ascii=False))
    except Exception as e:
        print(json.dumps({"passed": False, "is_usable": False, "score": 0, "feedback": f"Lỗi kiểm tra ảnh: {str(e)}"}, ensure_ascii=False))
        sys.exit(1)
