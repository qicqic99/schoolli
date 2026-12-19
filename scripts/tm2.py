"""TWD97 二度分帶座標在 119 與 121 分帶之間換算。

建置器與資料包只使用 EPSG:3826（中央經線 121°E）。澎湖、金門、連江的
門牌來源是 EPSG:3825（中央經線 119°E），擷取腳本用 `rezone` 換成
EPSG:3826 後寫入正規化輸入，來源座標原文另存在 `sourceX`／`sourceY`。

投影採 GRS80 橢球與 Krüger 級數（n 的四次項），在離中央經線數度內的
誤差遠小於 1 公釐。不依賴第三方套件，可在 `python3 -I` 下以
`scripts/python-module.py` 的 `load_module` 載入。
"""
import math
from decimal import Decimal, ROUND_HALF_EVEN

A = 6378137.0
F = 1 / 298.257222101
K0 = 0.9999
FALSE_EASTING = 250000.0
N = F / (2 - F)
RECTIFYING = A / (1 + N) * (1 + N**2 / 4 + N**4 / 64)
ALPHA = (
    N / 2 - 2 * N**2 / 3 + 5 * N**3 / 16 + 41 * N**4 / 180,
    13 * N**2 / 48 - 3 * N**3 / 5 + 557 * N**4 / 1440,
    61 * N**3 / 240 - 103 * N**4 / 140,
    49561 * N**4 / 161280,
)
BETA = (
    N / 2 - 2 * N**2 / 3 + 37 * N**3 / 96 - N**4 / 360,
    N**2 / 48 + N**3 / 15 - 437 * N**4 / 1440,
    17 * N**3 / 480 - 37 * N**4 / 840,
    4397 * N**4 / 161280,
)
ECCENTRICITY = math.sqrt(F * (2 - F))


def from_degrees(longitude, latitude, meridian):
    """經緯度（度）轉為指定中央經線的 TM2 平面座標（公尺）。"""
    phi = math.radians(latitude)
    lam = math.radians(longitude - meridian)
    sine = math.sin(phi)
    t = math.sinh(math.atanh(sine) - ECCENTRICITY * math.atanh(ECCENTRICITY * sine))
    xi = math.atan2(t, math.cos(lam))
    eta = math.atanh(math.sin(lam) / math.sqrt(1 + t * t))
    x, y = eta, xi
    for index, alpha in enumerate(ALPHA, 1):
        x += alpha * math.cos(2 * index * xi) * math.sinh(2 * index * eta)
        y += alpha * math.sin(2 * index * xi) * math.cosh(2 * index * eta)
    return FALSE_EASTING + K0 * RECTIFYING * x, K0 * RECTIFYING * y


def to_degrees(easting, northing, meridian):
    """指定中央經線的 TM2 平面座標（公尺）轉為經緯度（度）。"""
    xi = northing / (K0 * RECTIFYING)
    eta = (easting - FALSE_EASTING) / (K0 * RECTIFYING)
    xi0, eta0 = xi, eta
    for index, beta in enumerate(BETA, 1):
        xi0 -= beta * math.sin(2 * index * xi) * math.cosh(2 * index * eta)
        eta0 -= beta * math.cos(2 * index * xi) * math.sinh(2 * index * eta)
    chi = math.asin(math.sin(xi0) / math.cosh(eta0))
    # 由等角緯度反解大地緯度；迭代在雙精度下數次即收斂。
    phi = chi
    for _ in range(8):
        sine = math.sin(phi)
        phi = math.asin(
            math.tanh(math.atanh(math.sin(chi)) + ECCENTRICITY * math.atanh(ECCENTRICITY * sine))
        )
    lam = math.atan2(math.sinh(eta0), math.cos(xi0))
    return meridian + math.degrees(lam), math.degrees(phi)


def _millimetres(value):
    text = str(Decimal(repr(value)).quantize(Decimal("0.001"), rounding=ROUND_HALF_EVEN))
    return text.rstrip("0").rstrip(".") if "." in text else text


def rezone(easting, northing, source_meridian=119, target_meridian=121):
    """把座標文字從一個分帶換到另一個分帶，輸出四捨五入到公釐的十進位文字。"""
    longitude, latitude = to_degrees(float(easting), float(northing), source_meridian)
    x, y = from_degrees(longitude, latitude, target_meridian)
    return _millimetres(x), _millimetres(y)
