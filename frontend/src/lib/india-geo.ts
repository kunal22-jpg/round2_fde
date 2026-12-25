// Lightweight offline India pincode / 2-digit prefix / city centroid lookup
// Zero external geocoding calls (₹0 budget compliant, instant in-browser)

export interface GeoPoint {
  lat: number
  lon: number
  city: string
}

const EXACT_PINCODES: Record<string, GeoPoint> = {
  "110059": { lat: 28.6219, lon: 77.058, city: "Delhi" },
  "110001": { lat: 28.6328, lon: 77.2197, city: "New Delhi" },
  "122001": { lat: 28.4595, lon: 77.0266, city: "Gurugram" },
  "122002": { lat: 28.4721, lon: 77.0937, city: "Gurugram" },
  "122018": { lat: 28.4143, lon: 77.0445, city: "Gurugram" },
  "201301": { lat: 28.5706, lon: 77.326, city: "Noida" },
  "201001": { lat: 28.6692, lon: 77.4538, city: "Ghaziabad" },
  "226010": { lat: 26.8542, lon: 80.9963, city: "Lucknow" },
  "226001": { lat: 26.8467, lon: 80.9462, city: "Lucknow" },
  "208001": { lat: 26.4499, lon: 80.3319, city: "Kanpur" },
  "221001": { lat: 25.3176, lon: 82.9739, city: "Varanasi" },
  "282001": { lat: 27.1767, lon: 78.0081, city: "Agra" },
  "302019": { lat: 26.9124, lon: 75.7873, city: "Jaipur" },
  "302001": { lat: 26.9124, lon: 75.7873, city: "Jaipur" },
  "380001": { lat: 23.0225, lon: 72.5714, city: "Ahmedabad" },
  "395003": { lat: 21.1702, lon: 72.8311, city: "Surat" },
  "400001": { lat: 18.9322, lon: 72.8264, city: "Mumbai" },
  "400053": { lat: 19.1363, lon: 72.8277, city: "Mumbai" },
  "400069": { lat: 19.1197, lon: 72.8464, city: "Mumbai" },
  "400601": { lat: 19.2183, lon: 72.9781, city: "Thane" },
  "411001": { lat: 18.5204, lon: 73.8567, city: "Pune" },
  "411002": { lat: 18.5158, lon: 73.8567, city: "Pune" },
  "411057": { lat: 18.5913, lon: 73.7389, city: "Pune" },
  "440001": { lat: 21.1458, lon: 79.0882, city: "Nagpur" },
  "452001": { lat: 22.7196, lon: 75.8577, city: "Indore" },
  "462001": { lat: 23.2599, lon: 77.4126, city: "Bhopal" },
  "500001": { lat: 17.385, lon: 78.4867, city: "Hyderabad" },
  "500081": { lat: 17.4483, lon: 78.3915, city: "Hyderabad" },
  "560001": { lat: 12.9716, lon: 77.5946, city: "Bengaluru" },
  "560034": { lat: 12.9352, lon: 77.6245, city: "Bengaluru" },
  "560102": { lat: 12.9116, lon: 77.6389, city: "Bengaluru" },
  "600001": { lat: 13.0827, lon: 80.2707, city: "Chennai" },
  "600042": { lat: 12.9815, lon: 80.218, city: "Chennai" },
  "641001": { lat: 11.0168, lon: 76.9558, city: "Coimbatore" },
  "682001": { lat: 9.9312, lon: 76.2673, city: "Kochi" },
  "700001": { lat: 22.5726, lon: 88.3639, city: "Kolkata" },
  "700091": { lat: 22.5726, lon: 88.4339, city: "Kolkata" },
  "751001": { lat: 20.2961, lon: 85.8245, city: "Bhubaneswar" },
  "781001": { lat: 26.1445, lon: 91.7362, city: "Guwahati" },
  "800001": { lat: 25.6093, lon: 85.1376, city: "Patna" },
  "834001": { lat: 23.3441, lon: 85.3096, city: "Ranchi" },
  "160001": { lat: 30.7333, lon: 76.7794, city: "Chandigarh" },
  "141001": { lat: 30.901, lon: 75.8573, city: "Ludhiana" },
  "248001": { lat: 30.3165, lon: 78.0322, city: "Dehradun" },
}

const CITY_CENTROIDS: Record<string, GeoPoint> = {
  delhi: { lat: 28.6139, lon: 77.209, city: "Delhi" },
  "new delhi": { lat: 28.6139, lon: 77.209, city: "New Delhi" },
  gurugram: { lat: 28.4595, lon: 77.0266, city: "Gurugram" },
  gurgaon: { lat: 28.4595, lon: 77.0266, city: "Gurugram" },
  noida: { lat: 28.5355, lon: 77.391, city: "Noida" },
  faridabad: { lat: 28.4089, lon: 77.3178, city: "Faridabad" },
  ghaziabad: { lat: 28.6692, lon: 77.4538, city: "Ghaziabad" },
  mumbai: { lat: 19.076, lon: 72.8777, city: "Mumbai" },
  thane: { lat: 19.2183, lon: 72.9781, city: "Thane" },
  "navi mumbai": { lat: 19.033, lon: 73.0297, city: "Navi Mumbai" },
  pune: { lat: 18.5204, lon: 73.8567, city: "Pune" },
  bengaluru: { lat: 12.9716, lon: 77.5946, city: "Bengaluru" },
  bangalore: { lat: 12.9716, lon: 77.5946, city: "Bengaluru" },
  chennai: { lat: 13.0827, lon: 80.2707, city: "Chennai" },
  hyderabad: { lat: 17.385, lon: 78.4867, city: "Hyderabad" },
  kolkata: { lat: 22.5726, lon: 88.3639, city: "Kolkata" },
  jaipur: { lat: 26.9124, lon: 75.7873, city: "Jaipur" },
  ahmedabad: { lat: 23.0225, lon: 72.5714, city: "Ahmedabad" },
  surat: { lat: 21.1702, lon: 72.8311, city: "Surat" },
  lucknow: { lat: 26.8467, lon: 80.9462, city: "Lucknow" },
  kanpur: { lat: 26.4499, lon: 80.3319, city: "Kanpur" },
  varanasi: { lat: 25.3176, lon: 82.9739, city: "Varanasi" },
  agra: { lat: 27.1767, lon: 78.0081, city: "Agra" },
  patna: { lat: 25.5941, lon: 85.1376, city: "Patna" },
  indore: { lat: 22.7196, lon: 75.8577, city: "Indore" },
  bhopal: { lat: 23.2599, lon: 77.4126, city: "Bhopal" },
  nagpur: { lat: 21.1458, lon: 79.0882, city: "Nagpur" },
  coimbatore: { lat: 11.0168, lon: 76.9558, city: "Coimbatore" },
  madurai: { lat: 9.9252, lon: 78.1198, city: "Madurai" },
  kochi: { lat: 9.9312, lon: 76.2673, city: "Kochi" },
  trivandrum: { lat: 8.5241, lon: 76.9366, city: "Thiruvananthapuram" },
  chandigarh: { lat: 30.7333, lon: 76.7794, city: "Chandigarh" },
  ludhiana: { lat: 30.901, lon: 75.8573, city: "Ludhiana" },
  amritsar: { lat: 31.634, lon: 74.8723, city: "Amritsar" },
  guwahati: { lat: 26.1445, lon: 91.7362, city: "Guwahati" },
  bhubaneswar: { lat: 20.2961, lon: 85.8245, city: "Bhubaneswar" },
  ranchi: { lat: 23.3441, lon: 85.3096, city: "Ranchi" },
  raipur: { lat: 21.2514, lon: 81.6296, city: "Raipur" },
  dehradun: { lat: 30.3165, lon: 78.0322, city: "Dehradun" },
  visakhapatnam: { lat: 17.6868, lon: 83.2185, city: "Visakhapatnam" },
  mysuru: { lat: 12.2958, lon: 76.6394, city: "Mysuru" },
  vadodara: { lat: 22.3072, lon: 73.1812, city: "Vadodara" },
}

// 2-digit postal circle centroids (fallback when exact pincode or city isn't matched)
const PREFIX_2: Record<string, GeoPoint> = {
  "11": { lat: 28.6139, lon: 77.209, city: "Delhi NCR" },
  "12": { lat: 28.4595, lon: 77.0266, city: "Haryana" },
  "13": { lat: 29.6857, lon: 76.9905, city: "Haryana North" },
  "14": { lat: 30.901, lon: 75.8573, city: "Punjab" },
  "15": { lat: 30.21, lon: 74.9455, city: "Punjab West" },
  "16": { lat: 30.7333, lon: 76.7794, city: "Chandigarh" },
  "17": { lat: 31.1048, lon: 77.1734, city: "Himachal" },
  "18": { lat: 32.7266, lon: 74.857, city: "Jammu" },
  "20": { lat: 28.5706, lon: 77.326, city: "West UP / Noida" },
  "21": { lat: 25.4358, lon: 81.8463, city: "Prayagraj" },
  "22": { lat: 26.8467, lon: 80.9462, city: "Lucknow" },
  "23": { lat: 25.3176, lon: 82.9739, city: "East UP" },
  "24": { lat: 30.3165, lon: 78.0322, city: "Uttarakhand" },
  "25": { lat: 28.9845, lon: 77.7064, city: "Meerut" },
  "26": { lat: 28.367, lon: 79.4304, city: "Bareilly" },
  "27": { lat: 26.7606, lon: 83.3732, city: "Gorakhpur" },
  "28": { lat: 27.1767, lon: 78.0081, city: "Agra" },
  "30": { lat: 26.9124, lon: 75.7873, city: "Jaipur" },
  "31": { lat: 24.5854, lon: 73.7125, city: "Udaipur" },
  "32": { lat: 25.2138, lon: 75.8648, city: "Kota" },
  "33": { lat: 28.0229, lon: 73.3119, city: "Bikaner" },
  "34": { lat: 26.2389, lon: 73.0243, city: "Jodhpur" },
  "36": { lat: 22.3039, lon: 70.8022, city: "Rajkot" },
  "37": { lat: 23.242, lon: 69.6669, city: "Kutch" },
  "38": { lat: 23.0225, lon: 72.5714, city: "Ahmedabad" },
  "39": { lat: 21.1702, lon: 72.8311, city: "Surat" },
  "40": { lat: 19.076, lon: 72.8777, city: "Mumbai" },
  "41": { lat: 18.5204, lon: 73.8567, city: "Pune" },
  "42": { lat: 19.9975, lon: 73.7898, city: "Nashik" },
  "43": { lat: 19.8762, lon: 75.3433, city: "Aurangabad" },
  "44": { lat: 21.1458, lon: 79.0882, city: "Nagpur" },
  "45": { lat: 22.7196, lon: 75.8577, city: "Indore" },
  "46": { lat: 23.2599, lon: 77.4126, city: "Bhopal" },
  "47": { lat: 26.2183, lon: 78.1828, city: "Gwalior" },
  "48": { lat: 23.1815, lon: 79.9864, city: "Jabalpur" },
  "49": { lat: 21.2514, lon: 81.6296, city: "Raipur" },
  "50": { lat: 17.385, lon: 78.4867, city: "Hyderabad" },
  "51": { lat: 14.6819, lon: 77.6006, city: "Anantapur" },
  "52": { lat: 16.5062, lon: 80.648, city: "Vijayawada" },
  "53": { lat: 17.6868, lon: 83.2185, city: "Visakhapatnam" },
  "56": { lat: 12.9716, lon: 77.5946, city: "Bengaluru" },
  "57": { lat: 12.2958, lon: 76.6394, city: "Mysuru" },
  "58": { lat: 15.3647, lon: 75.124, city: "Hubballi" },
  "60": { lat: 13.0827, lon: 80.2707, city: "Chennai" },
  "62": { lat: 9.9252, lon: 78.1198, city: "Madurai" },
  "63": { lat: 11.6643, lon: 78.146, city: "Salem" },
  "64": { lat: 11.0168, lon: 76.9558, city: "Coimbatore" },
  "67": { lat: 11.2588, lon: 75.7804, city: "Kozhikode" },
  "68": { lat: 9.9312, lon: 76.2673, city: "Kochi" },
  "69": { lat: 8.5241, lon: 76.9366, city: "Thiruvananthapuram" },
  "70": { lat: 22.5726, lon: 88.3639, city: "Kolkata" },
  "71": { lat: 23.2324, lon: 87.8615, city: "West Bengal" },
  "73": { lat: 26.7271, lon: 88.3953, city: "Siliguri" },
  "75": { lat: 20.2961, lon: 85.8245, city: "Bhubaneswar" },
  "78": { lat: 26.1445, lon: 91.7362, city: "Guwahati" },
  "80": { lat: 25.5941, lon: 85.1376, city: "Patna" },
  "81": { lat: 25.2425, lon: 86.9842, city: "Bhagalpur" },
  "82": { lat: 24.7914, lon: 85.0002, city: "Gaya" },
  "83": { lat: 23.3441, lon: 85.3096, city: "Ranchi" },
  "84": { lat: 26.1209, lon: 85.3647, city: "Muzaffarpur" },
}

// Deterministic tiny jitter so distinct pincodes inside the same circle don't stack invisibly
function jitter(seed: string, scale = 0.08): number {
  let h = 0
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) | 0
  return (((h % 1000) / 1000) - 0.5) * scale
}

export function resolveIndianGeo(
  pincodeRaw: string,
  cityRaw?: string
): { lat: number; lon: number; city: string; matched: boolean } {
  const pin = String(pincodeRaw || "").replace(/\D/g, "")
  if (pin.length === 6 && EXACT_PINCODES[pin]) {
    const p = EXACT_PINCODES[pin]
    return { ...p, city: cityRaw?.trim() || p.city, matched: true }
  }
  const cityKey = (cityRaw || "").trim().toLowerCase()
  if (cityKey && CITY_CENTROIDS[cityKey]) {
    const c = CITY_CENTROIDS[cityKey]
    return {
      lat: c.lat + jitter(pin || cityKey, 0.06),
      lon: c.lon + jitter(`${pin || cityKey}x`, 0.06),
      city: cityRaw?.trim() || c.city,
      matched: true,
    }
  }
  if (pin.length >= 2 && PREFIX_2[pin.slice(0, 2)]) {
    const p = PREFIX_2[pin.slice(0, 2)]
    return {
      lat: p.lat + jitter(pin, 0.18),
      lon: p.lon + jitter(`${pin}x`, 0.18),
      city: cityRaw?.trim() || p.city,
      matched: true,
    }
  }
  return { lat: 22.9734, lon: 78.6569, city: cityRaw?.trim() || "India", matched: false }
}
