export const POPULAR_MAKES = [
  "Toyota","Nissan","Mazda","Mitsubishi","Subaru","Honda","Suzuki","Isuzu",
  "Mercedes-Benz","BMW","Audi","Volkswagen","Hyundai","Kia","Ford",
  "Land Rover","Jeep","Volvo","Peugeot","Renault","Chevrolet","Lexus","Opel","Infiniti",
]

export const POPULAR_MODELS: Record<string, string[]> = {
  Toyota:          ["Corolla","Camry","Land Cruiser","Prado","Hilux","RAV4","Vitz","Fielder","Harrier","Avensis","Wish","Rush","Noah","Alphard","Sienta","Fortuner","Hiace","Probox","Mark X","Auris","Yaris"],
  Nissan:          ["X-Trail","Juke","Patrol","Navara","Note","Tiida","Micra","March","Serena","Civilian","Urvan","Bluebird","Primera","Almera","Murano","Pathfinder","Frontier"],
  Mazda:           ["Demio","Axela","Atenza","CX-5","CX-7","CX-9","B-Series","Premacy","Verisa","Tribute","CX-3"],
  Mitsubishi:      ["Outlander","Pajero","L200","Eclipse","Lancer","Galant","Colt","RVR","Grandis","Delica","Eclipse Cross"],
  Subaru:          ["Forester","Impreza","Legacy","Outback","Tribeca","XV","BRZ","WRX","Crosstrek"],
  Honda:           ["Civic","Accord","CR-V","HR-V","Fit/Jazz","Pilot","Odyssey","Freed","Vezel","Stream","BR-V"],
  Suzuki:          ["Alto","Swift","Vitara","Ignis","Jimny","Baleno","Grand Vitara","Liana","SX4","Ertiga","Celerio"],
  Isuzu:           ["D-Max","MU-X","Trooper","KB Series","NPR","NQR","FRR","ELF"],
  "Mercedes-Benz": ["C-Class","E-Class","S-Class","GLE","GLC","ML","A-Class","Sprinter","Vito","Viano"],
  BMW:             ["3 Series","5 Series","7 Series","X3","X5","X6","1 Series","2 Series","4 Series","X1","X7"],
  Audi:            ["A3","A4","A5","A6","Q3","Q5","Q7","TT","R8","A1"],
  Volkswagen:      ["Golf","Polo","Passat","Tiguan","Touareg","Jetta","Amarok","Transporter","Caddy"],
  Hyundai:         ["Tucson","Santa Fe","i10","i20","Elantra","Sonata","Accent","ix35","Grand i10","Creta"],
  Kia:             ["Sportage","Sorento","Picanto","Rio","Cerato","Carnival","Soul","Stonic"],
  Ford:            ["Ranger","Explorer","Escape","Focus","Fiesta","Everest","Transit","EcoSport","Puma"],
  "Land Rover":    ["Discovery","Range Rover","Defender","Freelander","Range Rover Sport","Range Rover Evoque","Velar"],
  Jeep:            ["Wrangler","Grand Cherokee","Cherokee","Compass","Patriot","Renegade","Gladiator"],
  Lexus:           ["LX","GX","RX","NX","IS","ES","LS","UX","LX 570"],
  Volvo:           ["XC60","XC90","S60","S80","V40","V60","XC40"],
  Peugeot:         ["208","308","508","2008","3008","5008","Partner","Boxer"],
  Renault:         ["Clio","Megane","Duster","Captur","Koleos","Logan","Sandero"],
  Chevrolet:       ["Captiva","Traverse","Cruze","Trailblazer","Aveo","Spark","Tahoe"],
  Opel:            ["Astra","Corsa","Vectra","Antara","Zafira","Combo"],
  Infiniti:        ["Q50","Q60","QX50","QX60","QX70","QX80","G37"],
}

export const MAKE_LOGO: Record<string, string> = {
  Toyota:          "https://logo.clearbit.com/toyota.com",
  Nissan:          "https://logo.clearbit.com/nissan.com",
  Mazda:           "https://logo.clearbit.com/mazda.com",
  Mitsubishi:      "https://logo.clearbit.com/mitsubishi.com",
  Subaru:          "https://logo.clearbit.com/subaru.com",
  Honda:           "https://logo.clearbit.com/honda.com",
  Suzuki:          "https://logo.clearbit.com/suzuki.com",
  Isuzu:           "https://logo.clearbit.com/isuzu.com",
  "Mercedes-Benz": "https://logo.clearbit.com/mercedes-benz.com",
  BMW:             "https://logo.clearbit.com/bmw.com",
  Audi:            "https://logo.clearbit.com/audi.com",
  Volkswagen:      "https://logo.clearbit.com/volkswagen.com",
  Hyundai:         "https://logo.clearbit.com/hyundai.com",
  Kia:             "https://logo.clearbit.com/kia.com",
  Ford:            "https://logo.clearbit.com/ford.com",
  "Land Rover":    "https://logo.clearbit.com/landrover.com",
  Jeep:            "https://logo.clearbit.com/jeep.com",
  Lexus:           "https://logo.clearbit.com/lexus.com",
  Volvo:           "https://logo.clearbit.com/volvocars.com",
  Peugeot:         "https://logo.clearbit.com/peugeot.com",
  Renault:         "https://logo.clearbit.com/renault.com",
  Chevrolet:       "https://logo.clearbit.com/chevrolet.com",
}

/** Makes and models for the other plated vehicles; the lists above are cars. */
export const OTHER_MODELS: Record<string, Record<string, string[]>> = {
  motorcycles: {
    Bajaj: ["Boxer BM 100", "Boxer BM 125", "Boxer BM 150", "Pulsar 150", "Discover 125"], TVS: ["HLX 100", "HLX 125", "HLX 150", "Apache RTR"],
    Honda: ["CG 125", "CB 125", "XL 125", "Ace 125"], Yamaha: ["YBR 125", "Crux", "DT 125", "XTZ 125"], Suzuki: ["GN 125", "AX 100"], Haojue: ["HJ125", "HJ150"],
    Sanlg: ["SL125", "SL150"], Fekon: ["FK125", "FK150"], KingLion: ["KL125", "KL150"], KTM: ["Duke 200", "Adventure 390"],
  },
  bajaj: { Bajaj: ["RE 4S", "RE Maxima", "RE Compact"], TVS: ["King Deluxe", "King Duramax"], Piaggio: ["Ape City", "Ape Xtra"] },
}
