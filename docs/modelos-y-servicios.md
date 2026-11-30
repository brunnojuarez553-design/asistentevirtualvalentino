# Relación entre vehículos y servicios · Valentino Motors

El cliente no necesita conocer el nombre del pack ni un código de motor. El asistente conserva modelo, año, cilindrada, variante híbrida y códigos aportados; relaciona esa información con los servicios activos y comercialmente aprobados del negocio. Pregunta solamente el dato que falta. La relación es informativa: no crea una tarifa ni autoriza un procedimiento.

## Matriz inicial

| Vehículo declarado | Familia que se puede orientar | Distinción necesaria |
| --- | --- | --- |
| Corolla 2.0 desde 2020 | Dynamic Force / entonación | Gasolina o híbrido; mercado y versión |
| Corolla Cross 2.0 desde 2022 | Dynamic Force / entonación | No incluir versiones híbridas 1.8 |
| RAV4 2.5 desde 2019 | Dynamic Force / entonación | Gasolina o híbrido |
| Camry 2.5 desde 2018 | Dynamic Force / entonación | No incluir V6 3.5 |
| Prado, 4Runner o FJ Cruiser 4.0 | Entonación 1GR-FE | Generación y versión exacta |
| Tacoma 3.5 2016–2023 | Restauración y reprogramación Tacoma | No incluir 2.7 ni 2.4 turbo posteriores |
| Swift 1.2 | Pack Z12E/K12D | La versión/ficha o código debe distinguirlo de K12C/K12M |
| Transmisión K320 o UA80E | Mantenimiento específico | Código verificado; automática/CVT por sí solo no identifica la transmisión |

Son candidatos de orientación, no una lista exhaustiva de todos los vehículos y mercados. Un modelo importado o una variante no documentada se verifica por ficha/versión antes de recomendar el pack. Los modelos no relacionados no se asignan automáticamente. Diagnóstico y Oil Catch Can mantienen su evaluación específica; no se declara compatibilidad universal.

En el CRM las fichas conservan su texto comercial aprobado y añaden un desplegable con modelos orientativos. No se duplican los servicios ni se cambia su aprobación, precio o descripción en Supabase. La matriz compartida vive en `lib/vehicle-services.mjs` y se utiliza tanto en la orientación como en el contexto del proveedor IA. Otros negocios conservan su configuración.

## Referencias de identificación

Las fuentes describen aplicaciones de fábrica en mercados concretos; no validan el alcance comercial o técnico del taller. Los rangos de cribado no certifican cada variante intermedia ni importaciones.

- [Toyota Corolla 2020: versiones 2.0 M20A-FKS frente a 1.8 e híbrido 1.8](https://pressroom.toyota.com/driving-and-design-highlight-the-all-new-2020-toyota-corolla/)
- [Corolla Hatchback 2019: 2.0 Dynamic Force](https://global.toyota/en/newsroom/toyota/21904446.html). El año 2019 sin carrocería identificada se deja para verificación, no se asume sedán 2020.
- [Toyota Corolla Cross 2022, especificación estadounidense](https://pressroom.toyota.com/2022-toyota-corolla-cross-makes-u-s-debut-and-expands-corolla-lineup/)
- [Toyota RAV4 2019: A25A-FKS/FXS; UB80E/F y P710](https://www.toyotapartsandservice.com/collision_pros_pub/2019-rav4-new-model-technical-preview). Esas transmisiones no se convierten en UA80E.
- [Toyota Camry 2018: variantes 2.5, híbrida y V6](https://pressroom.toyota.com/2017-naias-detroit-toyota-camry/)
- [Toyota Land Cruiser Prado: 4.0 1GR-FE y otras motorizaciones](https://global.toyota/en/newsroom/toyota/23825616.html)
- [Toyota 4Runner, guía oficial 2011: variantes 2.7 y 4.0](https://assets.sia.toyota.com/publications/en/om-s/OM11R1QG/pdf/MY11_4Runner_QRG_lr.pdf)
- [Toyota FJ Cruiser: 4.0 1GR-FE](https://global.toyota/en/newsroom/toyota/22753581.html)
- [Toyota Tacoma 2016: 2.7 y 3.5 V6](https://pressroom.toyota.com/2016-toyota-tacoma-debut-aug17/), [Tacoma 2023](https://pressroom.toyota.com/2023-toyota-tacoma-adds-new-sr5-sx-and-chrome-packages/)
- [Suzuki Swift: Z12E y comparación con K12D](https://www.globalsuzuki.com/pan-europeantestdrive2403/swift/presskit/pdf/swift_pressrelease_en.pdf)

## Validación

Pruebas de conversación en varios mensajes; no híbrido frente a híbrido; correcciones de vehículo; códigos contradictorios; exclusión de otros motores; servicios inactivos; transmisión no inferida; catálogo por negocio; respaldo sin IA y sin precios. No se enviaron mensajes reales ni se activaron canales con este cambio.
