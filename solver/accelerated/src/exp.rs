//! V8's `Math.exp` (`base::ieee754::exp`, fdlibm `e_exp.c`) ported line by line for bit-exact Gun Stability
//! RMS (spec §4). Source: `deps/v8/src/base/ieee754.cc` at Node v24.22.0 (V8 13.6; same file as v24.18.0).
//! Constants are exact bit patterns; only IEEE basic operations and bit manipulation are used (no FMA, no libm).
//! Verified bit for bit against Node's `Math.exp` by `tests/accelerated_exp.mjs`.

// The following is adapted from fdlibm (http://www.netlib.org/fdlibm).
//
// ====================================================
// Copyright (C) 1993 by Sun Microsystems, Inc. All rights reserved.
//
// Developed at SunSoft, a Sun Microsystems, Inc. business.
// Permission to use, copy, modify, and distribute this
// software is freely granted, provided that this notice
// is preserved.
// ====================================================
//
// The original source code covered by the above license above has been
// modified significantly by Google Inc.
// Copyright 2016 the V8 project authors. All rights reserved.
//
// V8's licence (deps/v8/LICENSE):
//
// Redistribution and use in source and binary forms, with or without
// modification, are permitted provided that the following conditions are
// met:
//
//     * Redistributions of source code must retain the above copyright
//       notice, this list of conditions and the following disclaimer.
//     * Redistributions in binary form must reproduce the above
//       copyright notice, this list of conditions and the following
//       disclaimer in the documentation and/or other materials provided
//       with the distribution.
//     * Neither the name of Google Inc. nor the names of its
//       contributors may be used to endorse or promote products derived
//       from this software without specific prior written permission.
//
// THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS
// "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT
// LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR
// A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT
// OWNER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL,
// SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT
// LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE,
// DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY
// THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
// (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
// OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.

/* exp(x)
 * Returns the exponential of x.
 *
 * Method
 *   1. Argument reduction:
 *      Reduce x to an r so that |r| <= 0.5*ln2 ~ 0.34658.
 *      Given x, find r and integer k such that
 *
 *               x = k*ln2 + r,  |r| <= 0.5*ln2.
 *
 *      Here r will be represented as r = hi-lo for better
 *      accuracy.
 *
 *   2. Approximation of exp(r) by a special rational function on
 *      the interval [0,0.34658]:
 *      Write
 *          R(r**2) = r*(exp(r)+1)/(exp(r)-1) = 2 + r*r/6 - r**4/360 + ...
 *      We use a special Remes algorithm on [0,0.34658] to generate
 *      a polynomial of degree 5 to approximate R. The maximum error
 *      of this polynomial approximation is bounded by 2**-59. In
 *      other words,
 *          R(z) ~ 2.0 + P1*z + P2*z**2 + P3*z**3 + P4*z**4 + P5*z**5
 *      (where z=r*r, and the values of P1 to P5 are listed below)
 *      and
 *          |                  5          |     -59
 *          | 2.0+P1*z+...+P5*z   -  R(z) | <= 2
 *          |                             |
 *      The computation of exp(r) thus becomes
 *                             2*r
 *              exp(r) = 1 + -------
 *                            R - r
 *                                 r*R1(r)
 *                     = 1 + r + ----------- (for better accuracy)
 *                                2 - R1(r)
 *      where
 *                               2       4             10
 *              R1(r) = r - (P1*r  + P2*r  + ... + P5*r   ).
 *
 *   3. Scale back to obtain exp(x):
 *      From step 1, we have
 *         exp(x) = 2^k * exp(r)
 *
 * Special cases:
 *      exp(INF) is INF, exp(NaN) is NaN;
 *      exp(-INF) is 0, and
 *      for finite argument, only exp(0)=1 is exact.
 *
 * Accuracy:
 *      according to an error analysis, the error is always less than
 *      1 ulp (unit in the last place).
 *
 * Misc. info.
 *      For IEEE double
 *          if x >  7.09782712893383973096e+02 then exp(x) overflow
 *          if x < -7.45133219101941108420e+02 then exp(x) underflow
 */

const ONE: f64 = 1.0;
const HALF: [f64; 2] = [0.5, -0.5];
const O_THRESHOLD: f64 = f64::from_bits(0x40862E42_FEFA39EF); // 7.09782712893383973096e+02
const U_THRESHOLD: f64 = f64::from_bits(0xC0874910_D52D3051); // -7.45133219101941108420e+02
const LN2_HI: [f64; 2] = [
    f64::from_bits(0x3FE62E42_FEE00000), // 6.93147180369123816490e-01
    f64::from_bits(0xBFE62E42_FEE00000), // -6.93147180369123816490e-01
];
const LN2_LO: [f64; 2] = [
    f64::from_bits(0x3DEA39EF_35793C76), // 1.90821492927058770002e-10
    f64::from_bits(0xBDEA39EF_35793C76), // -1.90821492927058770002e-10
];
const INVLN2: f64 = f64::from_bits(0x3FF71547_652B82FE); // 1.44269504088896338700e+00
const P1: f64 = f64::from_bits(0x3FC55555_5555553E); // 1.66666666666666019037e-01
const P2: f64 = f64::from_bits(0xBF66C16C_16BEBD93); // -2.77777777770155933842e-03
const P3: f64 = f64::from_bits(0x3F11566A_AF25DE2C); // 6.61375632143793436117e-05
const P4: f64 = f64::from_bits(0xBEBBBD41_C5D26BF1); // -1.65339022054652515390e-06
const P5: f64 = f64::from_bits(0x3E663769_72BEA4D0); // 4.13813679705723846039e-08
const E: f64 = f64::from_bits(0x4005BF0A_8B145769); // 2.718281828459045

// `static volatile` in V8 (keeps the compiler from folding `huge * huge`); folding gives the same IEEE result.
const HUGE: f64 = f64::from_bits(0x7E37E43C_8800759C); // 1.0e+300
const TWOM1000: f64 = f64::from_bits(0x01700000_00000000); // 2**-1000 = 9.33263618503218878990e-302
const TWO1023: f64 = f64::from_bits(0x7FE00000_00000000); // 0x1p1023 = 8.988465674311579539e307

/// High 32 bits of `d` (fdlibm `GET_HIGH_WORD`).
fn high_word(d: f64) -> u32 {
    (d.to_bits() >> 32) as u32
}

/// Low 32 bits of `d` (fdlibm `GET_LOW_WORD`).
fn low_word(d: f64) -> u32 {
    d.to_bits() as u32
}

/// A double from two 32-bit words (fdlibm `INSERT_WORDS`).
fn insert_words(ix0: u32, ix1: u32) -> f64 {
    f64::from_bits(((ix0 as u64) << 32) | ix1 as u64)
}

/// `Math.exp(x)` exactly as V8 computes it.
pub fn exp(x: f64) -> f64 {
    let mut x = x;
    let y: f64;
    let mut hi = 0.0;
    let mut lo = 0.0;
    let c: f64;
    let mut t: f64;
    let twopk: f64;
    let mut k: i32 = 0;
    let xsb: usize;
    let mut hx: u32;

    hx = high_word(x);
    xsb = ((hx >> 31) & 1) as usize; /* sign bit of x */
    hx &= 0x7FFFFFFF; /* high word of |x| */

    /* filter out non-finite argument */
    if hx >= 0x40862E42 {
        /* if |x|>=709.78... */
        if hx >= 0x7FF00000 {
            let lx = low_word(x);
            if ((hx & 0xFFFFF) | lx) != 0 {
                return x + x; /* NaN */
            } else {
                return if xsb == 0 { x } else { 0.0 }; /* exp(+-inf)={inf,0} */
            }
        }
        if x > O_THRESHOLD {
            return HUGE * HUGE; /* overflow */
        }
        if x < U_THRESHOLD {
            return TWOM1000 * TWOM1000; /* underflow */
        }
    }

    /* argument reduction */
    if hx > 0x3FD62E42 {
        /* if  |x| > 0.5 ln2 */
        if hx < 0x3FF0A2B2 {
            /* and |x| < 1.5 ln2 */
            /* V8 special-cases exp(1) to return the correct value of E, as the computation below would get
             * the last bit wrong. */
            if x == 1.0 {
                return E;
            }
            hi = x - LN2_HI[xsb];
            lo = LN2_LO[xsb];
            k = 1 - xsb as i32 - xsb as i32;
        } else {
            k = (INVLN2 * x + HALF[xsb]) as i32; // static_cast<int>: truncation toward zero (in range here)
            t = k as f64;
            hi = x - t * LN2_HI[0]; /* t*ln2HI is exact here */
            lo = t * LN2_LO[0];
        }
        x = hi - lo;
    } else if hx < 0x3E300000 {
        /* when |x|<2**-28 */
        if HUGE + x > ONE {
            return ONE + x; /* trigger inexact */
        }
    } else {
        k = 0;
    }

    /* x is now in primary range */
    t = x * x;
    if k >= -1021 {
        twopk = insert_words(0x3FF00000u32.wrapping_add((k as u32) << 20), 0);
    } else {
        twopk = insert_words(0x3FF00000u32.wrapping_add(((k + 1000) as u32) << 20), 0);
    }
    c = x - t * (P1 + t * (P2 + t * (P3 + t * (P4 + t * P5))));
    if k == 0 {
        return ONE - ((x * c) / (c - 2.0) - x);
    } else {
        y = ONE - ((lo - (x * c) / (2.0 - c)) - hi);
    }
    if k >= -1021 {
        if k == 1024 {
            return y * 2.0 * TWO1023;
        }
        y * twopk
    } else {
        y * twopk * TWOM1000
    }
}

#[cfg(test)]
mod tests {
    use super::exp;

    #[test]
    fn constants_match_their_decimal_values() {
        assert_eq!(super::O_THRESHOLD, 7.09782712893383973096e+02);
        assert_eq!(super::U_THRESHOLD, -7.45133219101941108420e+02);
        assert_eq!(super::HUGE, 1.0e+300);
        assert_eq!(super::TWOM1000, 9.33263618503218878990e-302);
        assert_eq!(super::TWO1023, 8.988465674311579539e307);
        assert_eq!(super::E, std::f64::consts::E);
    }

    #[test]
    fn special_cases() {
        assert_eq!(exp(0.0).to_bits(), 1.0f64.to_bits());
        assert_eq!(exp(-0.0).to_bits(), 1.0f64.to_bits());
        assert_eq!(exp(f64::INFINITY), f64::INFINITY);
        assert_eq!(exp(f64::NEG_INFINITY).to_bits(), 0.0f64.to_bits());
        assert!(exp(f64::NAN).is_nan());
        assert_eq!(exp(1.0), std::f64::consts::E);
        assert_eq!(exp(710.0), f64::INFINITY);
        assert_eq!(exp(-746.0).to_bits(), 0.0f64.to_bits());
        assert!(exp(-745.0) > 0.0 && exp(-745.0) < f64::MIN_POSITIVE);
    }

    // Values printed by Node 24 (V8 13.6.233.17-node.50): Math.exp(x) bit patterns.
    #[test]
    fn matches_v8_samples() {
        for (x, bits) in [
            (-0.025f64, 0x3FEF35BD_21F40ADCu64), // translationDecay = Math.exp(-2 / 80)
            (-3.0, 0x3FA97DB0_CCCEB0AF),
            (-1.0, 0x3FD78B56_362CEF38),
            (0.5, 0x3FFA6129_8E1E069C),
            (709.0, 0x7FDD422D_2BE5DC9B),
        ] {
            assert_eq!(exp(x).to_bits(), bits, "exp({x})");
        }
    }
}
