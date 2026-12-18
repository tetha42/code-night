package risk

import (
	"math"
	"strconv"
	"strings"
)

// jsNumber formats a float64 exactly like JavaScript's Number.prototype.toString,
// so reason texts match the legacy service ("42", "-9.9", "1e+21", "1.5e-7").
func jsNumber(x float64) string {
	switch {
	case x == 0:
		return "0" // also for -0
	case math.IsNaN(x):
		return "NaN"
	case math.IsInf(x, 1):
		return "Infinity"
	case math.IsInf(x, -1):
		return "-Infinity"
	}
	abs := math.Abs(x)
	if abs >= 1e21 || abs < 1e-6 {
		s := strconv.FormatFloat(x, 'e', -1, 64) // 1.5e-07
		mant, exp, _ := strings.Cut(s, "e")
		sign := exp[0]
		digits := strings.TrimLeft(exp[1:], "0")
		return mant + "e" + string(sign) + digits
	}
	return strconv.FormatFloat(x, 'f', -1, 64)
}
