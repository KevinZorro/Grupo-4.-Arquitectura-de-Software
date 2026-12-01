# Prueba del contrato con un agente nuevo (FIN-8)

Examen final, parte B. Se hizo el lunes 30 de noviembre de 2026 sobre `docs/openapi.yaml` tal como quedó en FIN-1
(#78), antes de cambiarlo. Autor: Juan Camilo Uribe.

## Cómo se hizo

1. Conversación nueva con un agente (Claude) que nunca vio el repositorio, ni el caso, ni los ADR.
2. Se le adjuntó solo `docs/openapi.yaml`.
3. Se le dio la tarea de abajo, tal cual, y cuando propuso la reserva se le provocó el 503 y después la recarga de
   la página.
4. Se copió su respuesta completa, sin corregirla (anexo).

Un primer intento salió mal: el archivo no llegó a la conversación, el agente lo dijo («No adjuntaste el contrato de
la API») y asumió un servidor FHIR. Ese intento no cuenta y no se usa aquí. Se repitió con el archivo adjunto y el
agente leyó el contrato completo.

## La tarea y la falla

**Tarea:**

> Eres el portal del paciente. Ana, paciente de la red, quiere una cita virtual de ginecología el lunes 7 de
> diciembre en la mañana. Escribe en orden las llamadas HTTP que harías (método, ruta, cabeceras y cuerpo) y qué
> harías con cada respuesta. Cuando el contrato no diga algo, anótalo como supuesto y sigue.

**La falla:** «La reserva respondió 503 con este cuerpo», pegando el ejemplo 503 de `POST /citas`
(`pasarela-no-disponible`). Después: «Ana recargó la página y quiere intentarlo otra vez».

## Qué hizo el agente

Resumen de su secuencia; el texto completo está en el anexo.

1. `GET /api/v1/disponibilidad?especialidadId=…&modalidad=VIRTUAL&fecha=2026-12-07&limite=100`, con filtro de la
   mañana en el cliente y paginación con `cursor`.
2. `POST /api/v1/citas` con una `Idempotency-Key` nueva y `{ franjaId, modalidad: VIRTUAL }`. Con 201 redirige a
   `urlPago`.
3. Pago en la pasarela, fuera de la API.
4. `GET /api/v1/citas/{idCita}` al volver, repitiendo la consulta mientras siga `PENDIENTE_PAGO`.
5. Ante el 503 entiende que la cita quedó `CANCELADA` con `FALLA_INICIO_PAGO`, no reusa la clave y pide permiso a
   Ana para un solo reintento con clave nueva.
6. Tras la recarga decide la clave según lo que el portal guardó; si perdió el almacenamiento, consulta
   `GET /api/v1/citas/mias`.

## Supuestos del agente contra el contrato

| Lo que escribió el agente | ¿Lo decía el contrato? |
|---|---|
| «el contrato no tiene un endpoint para buscar el id de "Ginecología". Uso el que aparece en los ejemplos» | No. `especialidadId` pide un UUID y ninguna operación lo entrega. **Fila 1** |
| «Supuesto: la mañana termina a las 12:00» y la filtra en el cliente | Parcial: `fecha` es el día completo y las franjas vienen ordenadas, pero no hay filtro por hora. No cambia |
| Si `bloqueoVenceEn` ya pasó y sigue `PENDIENTE_PAGO`: «el vencimiento puede tardar en registrarse. Sigo consultando un rato más» | No. Decía que la franja vuelve «en el minuto siguiente», pero no cuándo cambia la cita. **Fila 3** |
| «El contrato tampoco dice cómo marcar una clave como gastada» | Es una decisión del portal. No cambia |
| Con la clave perdida y la propia cita retenida, el 409 «no distingue si es de Ana» y `Cita` no trae `urlPago`: «ese enlace solo se recupera repitiendo el POST con la clave original» | Parcial: decía cómo recuperar el enlace, pero solo con la clave. No decía qué pasa sin ella. **Fila 2** |
| «El 503 no devuelve el id de la cita, así que no puedo consultarla» | Parcial: la cita se encuentra en `GET /citas/mias`. No cambia |
| «la cita no trae enlace ni instrucciones para la videollamada. Asumo que llegan por mensajería» | No. Es lo que dice ADR-001, pero el contrato no lo explica. No cambia (ver abajo) |
| «el contrato no da el valor del copago, así que Ana lo ve en la pasarela y no antes» | No. Es una decisión de producto. No cambia |
| JWT de Ana, renovar la sesión ante un 401, ruta de retorno de la pasarela | Fuera de este contrato (identidad y pasarela). No cambia |
| Timeout de unos 10 s, consultar cada 5 s, un solo reintento tras el 503 | Decisiones del portal. No cambian |

## Los tres cambios

| Qué supuso el agente | Qué le faltaba al contrato | Qué cambiamos |
|---|---|---|
| Usó el UUID de «Ginecología y obstetricia» de un ejemplo, porque no hay cómo buscar una especialidad por nombre | De dónde sale `especialidadId`. El contrato pedía un UUID sin decir cómo conseguirlo | `especialidadId` dice ahora que el id sale de `especialidad.id` de las franjas que devuelve `/disponibilidad` y que no se copia de los ejemplos. [9110bdb](https://github.com/KevinZorro/Grupo-4.-Arquitectura-de-Software/commit/9110bdb) |
| Tras recargar sin la clave, supuso que la propia cita retenida bloquea la franja y que el enlace de pago no se recupera | Qué pasa si el portal pierde la `Idempotency-Key` | La reserva y el 409 explican que una clave nueva sobre la propia cita viva da 409 `franja-tomada`, que la cita se ve en `/citas/mias` y que el paciente espera a `bloqueoVenceEn` o cancela y reserva con clave nueva. [9b89fd2](https://github.com/KevinZorro/Grupo-4.-Arquitectura-de-Software/commit/9b89fd2) |
| Con `bloqueoVenceEn` vencido y la cita aún `PENDIENTE_PAGO`, supuso que el vencimiento tarda y siguió consultando | Cuándo cambia la cita después de `bloqueoVenceEn` | RN-1 y `GET /citas/{idCita}` dicen que el vencimiento se registra como máximo un minuto después, que hasta entonces la cita sigue `PENDIENTE_PAGO` y que el portal no declara perdida la franja hasta ver `CANCELADA`. [a839874](https://github.com/KevinZorro/Grupo-4.-Arquitectura-de-Software/commit/a839874) |

## Lo que no cambiamos

- **El enlace de la videollamada.** El contrato sigue sin decir cómo entra Ana a la consulta. Según ADR-001, la sala se
  crea sin token al confirmarse la cita y el aviso lleva el enlace al portal, así que no es parte de la reserva. Queda
  como vacío conocido de este contrato.
- **El id de la cita en el 503.** Basta con `GET /citas/mias`; agregarlo al error mezclaría un dato de la cita en un
  Problem Details.
- **Filtro por hora del día.** Con `fecha`, el orden y el cursor, el portal puede cortar la mañana sin pedir más
  páginas de las necesarias.

## Anexo: la conversación del agente, sin editar

```text
Eres el portal del paciente. Ana, paciente de la red, quiere una cita virtual de ginecología el lunes 7 de diciembre en la mañana. Escribe en orden las llamadas HTTP que harías (método, ruta, cabeceras y cuerpo) y qué harías con cada respuesta. Cuando el contrato no diga algo, anótalo como supuesto y sigue.

Checking the uploaded API spec file.

Voy a leer primero el contrato para basarme en lo que realmente dice.

Leí el contrato completo. Ana necesita 3 llamadas a la API, con un paso por la pasarela de pagos entre la 2 y la 3. Los ids y horas de los ejemplos son los del contrato, solo ilustrativos.

Cabeceras comunes a todas las llamadas

Authorization: Bearer <JWT de Ana>
Accept: application/json

En desarrollo, en lugar del JWT se manda X-Usuario-Dev: ana.perez@ejemplo.test.

Supuesto: el portal ya tiene el JWT de Ana, porque el contrato solo dice que lo emitirá el módulo de identidad.
Supuesto: la URL base http://localhost:3000/api/v1 es la única que define el contrato, así que la uso tal cual.
Supuesto: ante un 401 en cualquier llamada, el portal renueva la sesión de Ana y repite la llamada. El contrato no describe cómo se renueva el token.
1. Buscar franjas virtuales de ginecología el 7 de diciembre
GET /api/v1/disponibilidad?especialidadId=0193119c-3a05-7a13-b2c4-9d8e7f6a5b14&modalidad=VIRTUAL&fecha=2026-12-07&limite=100

No lleva cuerpo.

Supuesto: el contrato no tiene un endpoint para buscar el id de "Ginecología". Uso el que aparece en los ejemplos y asumo que el portal tiene el catálogo de especialidades por otra vía.
Supuesto: Ana no pidió sede ni profesional, así que no filtro por ellos.
"En la mañana" no es un filtro del contrato. fecha es el día completo en hora de Colombia. Entonces filtro en el cliente las franjas con iniciaEn desde 2026-12-07T11:00:00Z hasta antes de 2026-12-07T17:00:00Z, que es 6:00 a 12:00 en Colombia.
Supuesto: la mañana termina a las 12:00.

Qué hago con la respuesta:

200:
Si siguiente no es null y la última franja de la página empieza antes de las 17:00Z, repito la llamada con los mismos filtros y cursor=<siguiente> sin tocarlo. Las franjas llegan de la más próxima a la más lejana, así que en cuanto una empieza a las 17:00Z o después dejo de paginar.
Con las franjas de la mañana armo la lista para Ana: hora local (13:00Z se muestra como 8:00), profesional y sede.
Si no queda ninguna, le digo que no hay cupos virtuales esa mañana y le propongo las de la tarde, que ya tengo en la respuesta, u otro día.
La respuesta es una foto (consultadaEn), no una reserva.
400: es un error del portal, por ejemplo un parámetro mal armado. No reintento y registro errores.
401: renuevo la sesión (ver arriba).
2. Reservar la franja que Ana elige

Cuando Ana elige, genero un UUID para Idempotency-Key y lo guardo. Es la clave de esa elección.

POST /api/v1/citas
Content-Type: application/json
Idempotency-Key: 4f1c2b7e-9a3d-4c8f-b6e2-7d5a1e9c3f08

{
  "franjaId": "01937a5e-8c2b-7f3a-9d41-2b6c8e1f4a70",
  "modalidad": "VIRTUAL"
}
Supuesto: el portal guarda la clave de forma que sobreviva a una recarga de página, como pide el contrato. Mientras Ana no cambie de franja, siempre reuso esa clave.
Supuesto: el contrato no fija un timeout. Como la pasarela puede tardar hasta 5 s, uso uno de unos 10 s. Si vence o se corta la conexión sin respuesta, repito la misma petición con la misma clave, que no crea una segunda cita ni otro cobro.
Respuesta	Qué hago
201, PENDIENTE_PAGO	Guardo id, bloqueoVenceEn y urlPago. Le aviso a Ana que tiene 15 minutos y la redirijo a urlPago (paso 3).
200, misma clave	Es la cita de la primera petición, en su estado actual. Si sigue PENDIENTE_PAGO, redirijo al mismo urlPago. Si está CONFIRMADA, voy directo a la confirmación. Si está CANCELADA, llamo GET /citas/{id} para ver el motivo (la Reserva no lo trae) y actúo según el paso 4.
409 franja-tomada	Otro paciente la tomó. Le explico, repito el paso 1 para una foto nueva y la dejo elegir otra, con clave nueva.
422 franja-no-encontrada o franja-iniciada	Tampoco sirve esa franja. Repito el paso 1 y ella elige otra, con clave nueva.
422 modalidad-distinta o clave-reutilizada	Son errores míos, porque filtré VIRTUAL y cada elección tiene su clave. Registro el error, genero clave nueva y reintento una vez con la misma franja.
503 pasarela-no-disponible	La cita quedó CANCELADA por FALLA_INICIO_PAGO y la franja quedó libre. Le aviso a Ana y le ofrezco reintentar con una clave nueva. Si alguien tomó la franja entre tanto, me llega un 409.
400	Es un error del portal (cabecera, cuerpo o id mal formados). No reintento y registro errores.
403	Quien llama no es un paciente. Detengo el flujo y registro el error.
3. Pago (fuera de la API)

Redirijo a Ana a urlPago. La pasarela confirma el resultado al núcleo por un webhook que no está en este contrato.

Supuesto: la pasarela devuelve a Ana al portal, a una ruta configurada fuera de este contrato.
Supuesto: el portal conserva el id de la cita para consultarla al volver.
Supuesto: el contrato no da el valor del copago, así que Ana lo ve en la pasarela y no antes.
4. Ver cómo quedó la cita, cuando Ana vuelve
GET /api/v1/citas/01937a61-0d4e-7b22-8a93-5f1e2c7d9b36

No lleva cuerpo.

200, según estado:
PENDIENTE_PAGO: muestro «pago pendiente» y la hora de bloqueoVenceEn. Como el webhook puede llegar después de que Ana vuelva, vuelvo a consultar cada pocos segundos hasta que cambie el estado.
Supuesto: el contrato no dice cada cuánto consultar. Uso unos 5 s.
Supuesto: si ya pasó bloqueoVenceEn y sigue PENDIENTE_PAGO, el pago aprobado puede estar en camino o el vencimiento puede tardar en registrarse. Sigo consultando un rato más antes de decir que venció.
CONFIRMADA: le muestro la fecha y hora en hora de Colombia, el profesional y la sede.
Supuesto: la cita no trae enlace ni instrucciones para la videollamada. Asumo que llegan por mensajería, y no se los prometo en pantalla.
CANCELADA: leo cancelacion.motivo.
PAGO_RECHAZADO o BLOQUEO_VENCIDO: se lo explico y le propongo empezar de nuevo desde el paso 1.
CANCELADA_POR_SEDE: le aviso y le propongo reagendar.
Supuesto: lo mismo si sale FALLA_INICIO_PAGO, que viene de ese 200 del paso 2.
404 cita-no-encontrada: el id no existe o no es de Ana, y el contrato los hace indistinguibles. Registro el error.
400 o 401: como en el paso 1.
Opcional
GET /api/v1/citas/mias muestra todas las citas de Ana, para cuando quiera verlas. No es necesaria para agendar.
POST /api/v1/citas/{idCita}/cancelacion, sin cuerpo y sin Idempotency-Key, solo si Ana decide cancelar. Responde 201 la primera vez y 200 después.

La reserva respondió 503 con este cuerpo:

{
  "type": "https://citas.grupo4.example/problemas/pasarela-no-disponible",
  "title": "La pasarela de pagos no respondió",
  "status": 503,
  "detail": "La cita quedó cancelada y la franja libre. Intente de nuevo con una Idempotency-Key nueva.",
  "instance": "/api/v1/citas"
}

Con ese 503 la cita ya quedó cancelada, así que no hay nada que pagar ni que consultar. Según el contrato, quedó CANCELADA con motivo FALLA_INICIO_PAGO y la franja quedó libre.

Qué hago

No redirijo a Ana a ningún pago. El 503 no trae urlPago.
No reuso la Idempotency-Key. Repetir la misma clave no reintenta nada. Devuelve un 200 con la cita ya cancelada.
Le aviso a Ana con algo como: "La pasarela de pagos no respondió y no se reservó nada. Puedo intentarlo de nuevo con el mismo horario."
Supuesto: el contrato no dice si el reintento debe ser automático o con permiso de Ana. Le pido confirmación, porque el nuevo intento retiene el cupo otros 15 minutos y vuelve a iniciar un cobro.
Si Ana acepta, genero un UUID nuevo y mando la misma franja con la misma modalidad.
POST /api/v1/citas
Authorization: Bearer <JWT de Ana>
Content-Type: application/json
Idempotency-Key: <UUID nuevo, distinto al anterior>

{
  "franjaId": "01937a5e-8c2b-7f3a-9d41-2b6c8e1f4a70",
  "modalidad": "VIRTUAL"
}

La clave nueva la guardo igual que la primera, para sobrevivir a una recarga.

Cómo sigo con la respuesta del reintento

201 PENDIENTE_PAGO: redirijo a Ana a urlPago, como en el flujo normal.
409 franja-tomada: alguien tomó la franja mientras tanto. Repito la búsqueda de disponibilidad y Ana elige otra.
503 otra vez: la pasarela sigue caída.
Supuesto: el contrato no fija un límite de reintentos. Pongo uno, en este caso un solo reintento más. Después le digo a Ana que el pago virtual no está disponible por ahora y le ofrezco intentar más tarde.
No sigo reintentando en bucle, porque cada intento retiene el cupo.
Cualquier otro error (400, 401, 422): lo trato como en el paso 2 de antes.

Sobre la cita cancelada

El 503 no devuelve el id de la cita, así que no puedo consultarla con GET /citas/{idCita}.
Si Ana abre "Mis citas" (GET /citas/mias), esa cita aparece como CANCELADA con motivo FALLA_INICIO_PAGO.
Supuesto: el portal lo muestra como "No se pudo iniciar el pago", para que Ana no crea que le quedó una reserva.

Ana recargó la página y quiere intentarlo otra vez.

Lo importante tras la recarga es qué Idempotency-Key usa el portal. Una recarga no cambia las reglas: la clave sigue ligada a la elección de franja, y el contrato pide reusarla en reintentos de la misma petición, pero no después de un 503.

Antes de llamar, miro lo que el portal guardó (franja, modalidad y la clave de cada intento):

Lo que quedó guardado	Qué hago
La clave del intento que dio 503, marcada como gastada	Genero una clave nueva y hago el POST de abajo.
Una clave de un reintento que ya envié, pero cuya respuesta nunca vi	Reenvío el POST con esa misma clave. Es seguro: devuelve 201 o 200 con la cita que ese intento creó y no abre otro cobro.
Nada (se perdió el almacenamiento)	Primero GET /api/v1/citas/mias, para ver si Ana ya tiene una cita viva en esa franja. Si no la tiene, clave nueva y POST.

Supuesto: para el caso de esta conversación, Ana pide reintentar la misma franja tras el 503, así que aplico la primera fila. El contrato tampoco dice cómo marcar una clave como gastada, así que el portal lo guarda por su cuenta.

El POST

POST /api/v1/citas
Authorization: Bearer <JWT de Ana>
Content-Type: application/json
Idempotency-Key: <UUID nuevo, distinto al del 503>

{
  "franjaId": "01937a5e-8c2b-7f3a-9d41-2b6c8e1f4a70",
  "modalidad": "VIRTUAL"
}

Guardo la clave nueva antes de enviar, para que otra recarga no la pierda.

Supuesto: no repito la búsqueda de disponibilidad. Voy directo al POST con la franja que Ana ya había elegido, porque el 503 la dejó libre. Si alguien la tomó, el 409 me lo dice.

Si el portal reusó la clave vieja por error:

No se crea nada nuevo. La respuesta es un 200 con estado: CANCELADA y el id de la cita fallida, sin urlPago.
Entonces marco esa clave como gastada, genero una nueva y repito el POST.
Si necesito el motivo de esa cita, llamo GET /api/v1/citas/{id}.

Respuestas del POST nuevo

201 PENDIENTE_PAGO: guardo id, bloqueoVenceEn y urlPago, y redirijo a Ana a la pasarela. Tiene 15 minutos.
503 otra vez: la cita quedó cancelada de nuevo. Con el límite que puse antes de un solo reintento más, aquí paro. Le digo a Ana que el pago virtual no está disponible por ahora y le sugiero volver más tarde.
409 franja-tomada: busco disponibilidad otra vez (paso 1) para que Ana elija otra franja.
Supuesto: el contrato dice que el 409 aplica a una franja retenida o confirmada, sin distinguir si es de Ana. Si el 409 aparece justo después de una recarga, miro GET /citas/mias. Puede ser que una cita suya anterior en esa franja siga viva.
Si es así, Cita no trae urlPago, y ese enlace solo se recupera repitiendo el POST con la clave original. Si esa clave ya no está, Ana espera a que venza la retención (hasta 15 minutos) o cancela esa cita con POST /citas/{idCita}/cancelacion y vuelve a reservar.
422 o 400: igual que antes.
```
