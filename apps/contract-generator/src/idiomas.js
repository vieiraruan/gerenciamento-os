'use strict';

/**
 * Idiomas da parte que o casal vê (área do casal, tela de entrar do casal, e-mail e PDF do orçamento do site):
 * português (padrão), inglês, espanhol, francês e alemão. As telas internas da equipe ficam em português.
 * Escolha: ?idioma=xx (grava o cookie lotus_idioma) › cookie › idioma do navegador › português.
 */
const fs = require('fs');
const path = require('path');

const IDIOMAS = ['pt', 'en', 'es', 'fr', 'de'];
const NOMES = { pt: 'Português', en: 'English', es: 'Español', fr: 'Français', de: 'Deutsch' };
const LOCALE = { pt: 'pt-BR', en: 'en-GB', es: 'es-ES', fr: 'fr-FR', de: 'de-DE' };
const COOKIE = 'lotus_idioma';

const valido = (l) => (IDIOMAS.includes(String(l || '').slice(0, 2).toLowerCase()) ? String(l).slice(0, 2).toLowerCase() : null);

/** Idioma do pedido: ?idioma › cookie › Accept-Language › pt. */
function escolher(req, url) {
  const q = url && valido(url.searchParams.get('idioma'));
  if (q) return q;
  const m = /(?:^|;\s*)lotus_idioma=([a-z]{2})/.exec(req.headers.cookie || '');
  if (m && valido(m[1])) return m[1];
  // idioma do país onde a pessoa está, calculado no navegador (local.js) e guardado nesta sessão
  const loc = /(?:^|;\s*)lotus_local=([a-z]{2})/.exec(req.headers.cookie || '');
  if (loc && valido(loc[1])) return loc[1];
  for (const parte of String(req.headers['accept-language'] || '').split(',')) {
    const l = valido(parte.trim());
    if (l) return l;
  }
  return 'pt';
}
const cookieIdioma = (l, seguro) => `${COOKIE}=${l}; Path=/; Max-Age=31536000; SameSite=Lax${seguro ? '; Secure' : ''}`;

// ------------------------------------------------------------------------------------------------
// Textos (servidor). {chave} é trocado pelos parâmetros.
// ------------------------------------------------------------------------------------------------
const T = {
  pt: {
    'entrar.titulo': 'Entrar', 'entrar.sub': 'sistema de gestão', 'entrar.casal': 'Área do casal', 'entrar.email': 'E-mail do contrato',
    'entrar.senha': 'Senha', 'entrar.botao': 'Entrar',
    'entrar.dica': 'Primeiro acesso: a senha é o <b>CPF do contrato</b> (só números). Em seguida vocês criam uma senha própria.',
    'entrar.equipe': 'equipe da Tayná', 'entrar.google': 'Entrar com Google', 'entrar.esqueceu': 'Esqueceu a senha? Fale com a Tayná.',
    'entrar.so_google': "Casal: entrem com a conta Google do mesmo e-mail que está no contrato. Não usam Google? Recebam um link de acesso por e-mail logo abaixo.", 'entrar.so_provedores': "Casal: entrem com a conta Google ou Microsoft (Hotmail, Outlook) do mesmo e-mail que está no contrato. Outro e-mail? Recebam um link de acesso logo abaixo.", 'entrar.microsoft': "Entrar com Microsoft", 'entrar.sem_google': "Outro e-mail? Receber link de acesso", 'entrar.link_enviado': "Se esse e-mail estiver no contrato, enviamos um link de acesso. Abram o e-mail (vejam também o spam) e toquem em \"Entrar\".", 'entrar.link_email': "E-mail que está no contrato", 'entrar.link_botao': "Enviar link de acesso", 'entrar.link_dica': "Sem senha: o link chega no e-mail de vocês e vale por 30 minutos.", 'erro.link_email': "Escrevam um e-mail válido.", 'erro.link_envio': "Não conseguimos enviar o e-mail agora. Tentem de novo em alguns minutos ou falem com a Tayná.", 'erro.link_expirou': "Este link de acesso venceu ou já foi usado. Peçam um novo.", 'link.assunto': "Seu acesso à área do casal – Tayná Alves", 'link.ola': "Olá, {nome}!", 'link.texto': "Para entrar na área do casal do Lotus, toquem no botão abaixo.", 'link.botao': "Entrar na área do casal", 'link.validade': "O link vale por {min} minutos e só pode ser usado uma vez.", 'link.ignorar': "Se vocês não pediram este acesso, é só ignorar este e-mail.", 'link.pagina_titulo': "Área do casal", 'link.pagina_botao': "Entrar", 'entrar.ou': 'ou', 'entrar.google_dica': 'Casal: com o Google do mesmo e-mail do contrato. A equipe da Tayná entra sempre por aqui.',
    'tarefa.texto': 'Escrevam a tarefa.', 'tarefa.limite': 'Limite de tarefas criadas atingido.', 'tarefa.nao_achada': 'Tarefa não encontrada. Atualizem a página.', 'tarefa.so_suas': 'Vocês só podem mudar as tarefas que vocês criaram.',
    'deg.fechada': 'Esta degustação já foi finalizada. Falem com a Tayná para reabrir.', 'deg.nao_achada': 'Degustação não encontrada.', 'deg.tem_notas': 'Essa pessoa já deu notas. Peçam à Tayná para retirar.',
    'conv.fechada': 'A lista de convidados já fechou para mudanças (véspera do casamento). Falem com a Tayná.', 'conv.nao_achado': 'Convidado não encontrado. Atualizem a página.', 'conv.nome': 'Escrevam o nome do convidado.', 'conv.limite': 'A lista chegou ao limite de convidados.', 'conv.sem_nome': 'Não achei a coluna "Nome". Copiem junto a linha de títulos da planilha (Nome, Gênero, Categoria…).', 'conv.nada': 'Não achei nomes no texto colado.',
    'entrar.privacidade': 'Privacidade', 'idioma': 'Idioma',
    'nova.titulo': 'Criar senha', 'nova.bemvindos': 'Bem-vindos!', 'nova.area': 'área do casal',
    'nova.dica': 'Criem uma senha para os próximos acessos (mínimo 8 caracteres). O CPF deixa de valer como senha.',
    'nova.senha': 'Nova senha', 'nova.repita': 'Repita a senha', 'nova.botao': 'Salvar e entrar',
    'erro.credenciais': 'E-mail ou senha incorretos.', 'erro.tentativas': 'Muitas tentativas. Espere 15 minutos e tente de novo.',
    'erro.informe': 'Informe o e-mail e a senha.', 'erro.equipe': 'Equipe da Tayná: use "Entrar com Google".', 'erro.origem': 'Origem não permitida.',
    'erro.expirou': 'O primeiro acesso expirou. Entre de novo com o CPF.', 'erro.curta': 'A senha precisa ter pelo menos 8 caracteres.',
    'erro.diferentes': 'As duas senhas não são iguais.', 'erro.cpf': 'A senha nova não pode ser o CPF.', 'erro.liberado': 'Acesso não liberado.',
    'erro.sessao': 'Sessão expirada. Entre de novo.',
    // site / orçamento
    'site.nome': 'Informe o nome do casal.', 'site.email': 'Informe um e-mail válido.', 'site.data': 'Data do casamento inválida.',
    'site.servico': 'Escolha um serviço da lista.', 'site.consentimento': 'Para enviar o orçamento por e-mail, marque a autorização.',
    'site.ja_marcada': 'A reunião de vocês já está marcada. Para mudar, falem com a Tayná no WhatsApp.', 'site.ocupado': 'Este horário acabou de ser ocupado. Escolha outro.', 'site.nao_encontrado': 'Pedido não encontrado.',
    'site.nao_sei': 'Ainda não sei',
    'orc.base': '{nome} (até {n} convidados)', 'orc.prof1': '1 profissional adicional ({c} convidados)', 'orc.profn': '{n} profissionais adicionais ({c} convidados)',
    'orc.dest': 'Destination — fora da Região Metropolitana do Recife (+15%)',
    'pdf.titulo': 'Orçamento prévio', 'pdf.emitido': 'Emitido em {d} · válido por {n} dias', 'pdf.data': 'Data do casamento', 'pdf.local': 'Local',
    'pdf.convidados': 'Convidados (aprox.)', 'pdf.servico': 'Serviço escolhido', 'pdf.total': 'Total estimado', 'pdf.incluido': 'O que está incluído: {d}.',
    'pdf.referencia': 'Serviços e valores de referência', 'pdf.seguimos': 'Como seguimos',
    'pdf.seguimos_txt': 'Este é um orçamento prévio, com valores de referência (equipe de 2 profissionais, até 150 convidados). A proposta final é fechada na conversa com a Tayná. A data fica reservada com o contrato assinado e 30% de entrada; o restante é combinado diretamente com vocês.',
    'mail.assunto': 'Seu orçamento prévio — {s}', 'mail.servicos': 'os serviços da assessoria', 'mail.ola': 'Olá, {nome}!',
    'mail.alegria': 'Que alegria receber o pedido de vocês{quando}{onde}.', 'mail.quando': ' para o casamento em <b>{d}</b>',
    'mail.pdf': 'O <b>orçamento prévio</b> de {s} está no PDF anexo. A proposta final e a reserva da data a Tayná fecha com vocês numa conversa.',
    'mail.botao': 'Conversar com a Tayná no WhatsApp', 'mail.carinho': 'Com carinho,<br>Tay',
    'mail.texto': 'Olá, {nome}! O orçamento prévio de {s} está no PDF anexo. Para conversar com a Tayná: {link}',
    'whats.tayna': 'Olá, Tayná! Sou {nome}, pedi um orçamento pelo site{quando} e gostaria de conversar.', 'whats.quando': ' (casamento em {d})',
  },
  en: {
    'entrar.titulo': 'Sign in', 'entrar.sub': 'management system', 'entrar.casal': "Couple's area", 'entrar.email': 'E-mail on the contract',
    'entrar.senha': 'Password', 'entrar.botao': 'Sign in',
    'entrar.dica': 'First access: the password is the <b>CPF/ID number on the contract</b> (digits only). Then you create your own password.',
    'entrar.equipe': "Tayná's team", 'entrar.google': 'Sign in with Google', 'entrar.esqueceu': 'Forgot your password? Talk to Tayná.',
    'entrar.so_google': "Couples: sign in with the Google account of the same e-mail that is on the contract. No Google? Get a sign-in link by e-mail below.", 'entrar.so_provedores': "Couples: sign in with the Google or Microsoft (Hotmail, Outlook) account of the same e-mail that is on the contract. Another e-mail? Get a sign-in link below.", 'entrar.microsoft': "Sign in with Microsoft", 'entrar.sem_google': "Another e-mail? Get a sign-in link", 'entrar.link_enviado': "If this e-mail is on the contract, we sent you a sign-in link. Open the e-mail (check spam too) and tap \"Sign in\".", 'entrar.link_email': "E-mail on the contract", 'entrar.link_botao': "Send sign-in link", 'entrar.link_dica': "No password: the link arrives in your inbox and is valid for 30 minutes.", 'erro.link_email': "Please enter a valid e-mail.", 'erro.link_envio': "We could not send the e-mail right now. Try again in a few minutes or talk to Tayná.", 'erro.link_expirou': "This sign-in link has expired or was already used. Request a new one.", 'link.assunto': "Your access to the couple's area – Tayná Alves", 'link.ola': "Hello, {nome}!", 'link.texto': "To enter the couple's area on Lotus, tap the button below.", 'link.botao': "Enter the couple's area", 'link.validade': "The link is valid for {min} minutes and can be used only once.", 'link.ignorar': "If you did not request this, just ignore this e-mail.", 'link.pagina_titulo': "Couple's area", 'link.pagina_botao': "Sign in", 'entrar.ou': 'or', 'entrar.google_dica': 'Couples: use the Google account with the same e-mail as the contract. Tayná\'s team always signs in here.',
    'tarefa.texto': 'Write the task.', 'tarefa.limite': 'Task limit reached.', 'tarefa.nao_achada': 'Task not found. Please reload the page.', 'tarefa.so_suas': 'You can only change the tasks you created.',
    'deg.fechada': 'This tasting has been closed. Please ask Tayná to reopen it.', 'deg.nao_achada': 'Tasting not found.', 'deg.tem_notas': 'This person has already rated dishes. Please ask Tayná to remove them.',
    'conv.fechada': 'The guest list is now closed for changes (day before the wedding). Please talk to Tayná.', 'conv.nao_achado': 'Guest not found. Please reload the page.', 'conv.nome': 'Write the guest\'s name.', 'conv.limite': 'The guest list has reached its limit.', 'conv.sem_nome': 'I could not find the "Name" column. Copy the header row of the spreadsheet too (Name, Gender, Category…).', 'conv.nada': 'No names found in the pasted text.',
    'entrar.privacidade': 'Privacy', 'idioma': 'Language',
    'nova.titulo': 'Create password', 'nova.bemvindos': 'Welcome!', 'nova.area': "couple's area",
    'nova.dica': 'Create a password for your next visits (at least 8 characters). The CPF will no longer work as a password.',
    'nova.senha': 'New password', 'nova.repita': 'Repeat the password', 'nova.botao': 'Save and sign in',
    'erro.credenciais': 'Incorrect e-mail or password.', 'erro.tentativas': 'Too many attempts. Wait 15 minutes and try again.',
    'erro.informe': 'Enter your e-mail and password.', 'erro.equipe': 'Tayná\'s team: use "Sign in with Google".', 'erro.origem': 'Origin not allowed.',
    'erro.expirou': 'Your first access expired. Sign in again with the CPF.', 'erro.curta': 'The password must have at least 8 characters.',
    'erro.diferentes': "The two passwords don't match.", 'erro.cpf': 'The new password cannot be the CPF.', 'erro.liberado': 'Access not granted.',
    'erro.sessao': 'Session expired. Please sign in again.',
    'site.nome': "Enter the couple's name.", 'site.email': 'Enter a valid e-mail.', 'site.data': 'Invalid wedding date.',
    'site.servico': 'Choose a service from the list.', 'site.consentimento': 'To receive the quote by e-mail, please tick the authorization.',
    'site.ja_marcada': 'Your meeting is already booked. To change it, message Tayná on WhatsApp.', 'site.ocupado': 'This time slot was just taken. Please choose another.', 'site.nao_encontrado': 'Request not found.',
    'site.nao_sei': "I don't know yet",
    'orc.base': '{nome} (up to {n} guests)', 'orc.prof1': '1 additional professional ({c} guests)', 'orc.profn': '{n} additional professionals ({c} guests)',
    'orc.dest': 'Destination — outside the Recife Metropolitan Area (+15%)',
    'pdf.titulo': 'Preliminary quote', 'pdf.emitido': 'Issued on {d} · valid for {n} days', 'pdf.data': 'Wedding date', 'pdf.local': 'Location',
    'pdf.convidados': 'Guests (approx.)', 'pdf.servico': 'Chosen service', 'pdf.total': 'Estimated total', 'pdf.incluido': "What's included: {d}.",
    'pdf.referencia': 'Services and reference prices', 'pdf.seguimos': 'Next steps',
    'pdf.seguimos_txt': 'This is a preliminary quote with reference prices (team of 2 professionals, up to 150 guests). The final proposal is agreed in a conversation with Tayná. The date is reserved with the signed contract and a 30% deposit; the balance is arranged directly with you.',
    'mail.assunto': 'Your preliminary quote — {s}', 'mail.servicos': 'our wedding planning services', 'mail.ola': 'Hello, {nome}!',
    'mail.alegria': 'We are so happy to receive your request{quando}{onde}.', 'mail.quando': ' for your wedding on <b>{d}</b>',
    'mail.pdf': 'The <b>preliminary quote</b> for {s} is in the attached PDF. Tayná will finalize the proposal and reserve the date with you in a conversation.',
    'mail.botao': 'Chat with Tayná on WhatsApp', 'mail.carinho': 'With love,<br>Tay',
    'mail.texto': 'Hello, {nome}! The preliminary quote for {s} is in the attached PDF. To talk to Tayná: {link}',
    'whats.tayna': "Hi Tayná! I'm {nome}, I requested a quote on the website{quando} and would like to talk.", 'whats.quando': ' (wedding on {d})',
  },
  es: {
    'entrar.titulo': 'Entrar', 'entrar.sub': 'sistema de gestión', 'entrar.casal': 'Área de la pareja', 'entrar.email': 'E-mail del contrato',
    'entrar.senha': 'Contraseña', 'entrar.botao': 'Entrar',
    'entrar.dica': 'Primer acceso: la contraseña es el <b>CPF/documento del contrato</b> (solo números). Después crean su propia contraseña.',
    'entrar.equipe': 'equipo de Tayná', 'entrar.google': 'Entrar con Google', 'entrar.esqueceu': '¿Olvidaron la contraseña? Hablen con Tayná.',
    'entrar.so_google': "Pareja: entren con la cuenta de Google del mismo e-mail que figura en el contrato. ¿No usan Google? Reciban un enlace de acceso por e-mail aquí abajo.", 'entrar.so_provedores': "Pareja: entren con la cuenta de Google o Microsoft (Hotmail, Outlook) del mismo e-mail del contrato. ¿Otro e-mail? Reciban un enlace de acceso aquí abajo.", 'entrar.microsoft': "Entrar con Microsoft", 'entrar.sem_google': "¿Otro e-mail? Recibir enlace de acceso", 'entrar.link_enviado': "Si ese e-mail está en el contrato, enviamos un enlace de acceso. Abran el e-mail (revisen también el spam) y toquen \"Entrar\".", 'entrar.link_email': "E-mail del contrato", 'entrar.link_botao': "Enviar enlace de acceso", 'entrar.link_dica': "Sin contraseña: el enlace llega a su e-mail y vale 30 minutos.", 'erro.link_email': "Escriban un e-mail válido.", 'erro.link_envio': "No pudimos enviar el e-mail ahora. Intenten de nuevo en unos minutos o hablen con Tayná.", 'erro.link_expirou': "Este enlace venció o ya fue usado. Pidan uno nuevo.", 'link.assunto': "Su acceso al área de la pareja – Tayná Alves", 'link.ola': "¡Hola, {nome}!", 'link.texto': "Para entrar en el área de la pareja de Lotus, toquen el botón de abajo.", 'link.botao': "Entrar en el área de la pareja", 'link.validade': "El enlace vale {min} minutos y solo se puede usar una vez.", 'link.ignorar': "Si no pidieron este acceso, ignoren este e-mail.", 'link.pagina_titulo': "Área de la pareja", 'link.pagina_botao': "Entrar", 'entrar.ou': 'o', 'entrar.google_dica': 'Pareja: con la cuenta de Google del mismo e-mail del contrato. El equipo de Tayná siempre entra por aquí.',
    'tarefa.texto': 'Escriban la tarea.', 'tarefa.limite': 'Se alcanzó el límite de tareas.', 'tarefa.nao_achada': 'Tarea no encontrada. Actualicen la página.', 'tarefa.so_suas': 'Solo pueden cambiar las tareas que ustedes crearon.',
    'deg.fechada': 'Esta degustación ya está cerrada. Pidan a Tayná que la reabra.', 'deg.nao_achada': 'No se encontró la degustación.', 'deg.tem_notas': 'Esa persona ya puso notas. Pidan a Tayná que la quite.',
    'conv.fechada': 'La lista de invitados ya está cerrada (víspera de la boda). Hablen con Tayná.', 'conv.nao_achado': 'Invitado no encontrado. Actualicen la página.', 'conv.nome': 'Escriban el nombre del invitado.', 'conv.limite': 'La lista llegó al límite de invitados.', 'conv.sem_nome': 'No encontré la columna "Nombre". Copien también la fila de títulos de la hoja (Nombre, Género, Categoría…).', 'conv.nada': 'No encontré nombres en el texto pegado.',
    'entrar.privacidade': 'Privacidad', 'idioma': 'Idioma',
    'nova.titulo': 'Crear contraseña', 'nova.bemvindos': '¡Bienvenidos!', 'nova.area': 'área de la pareja',
    'nova.dica': 'Creen una contraseña para los próximos accesos (mínimo 8 caracteres). El CPF deja de valer como contraseña.',
    'nova.senha': 'Nueva contraseña', 'nova.repita': 'Repitan la contraseña', 'nova.botao': 'Guardar y entrar',
    'erro.credenciais': 'E-mail o contraseña incorrectos.', 'erro.tentativas': 'Demasiados intentos. Esperen 15 minutos y vuelvan a intentarlo.',
    'erro.informe': 'Ingresen el e-mail y la contraseña.', 'erro.equipe': 'Equipo de Tayná: usen "Entrar con Google".', 'erro.origem': 'Origen no permitido.',
    'erro.expirou': 'El primer acceso caducó. Entren de nuevo con el CPF.', 'erro.curta': 'La contraseña debe tener al menos 8 caracteres.',
    'erro.diferentes': 'Las dos contraseñas no coinciden.', 'erro.cpf': 'La nueva contraseña no puede ser el CPF.', 'erro.liberado': 'Acceso no habilitado.',
    'erro.sessao': 'La sesión caducó. Entren de nuevo.',
    'site.nome': 'Indiquen el nombre de la pareja.', 'site.email': 'Indiquen un e-mail válido.', 'site.data': 'Fecha de la boda no válida.',
    'site.servico': 'Elijan un servicio de la lista.', 'site.consentimento': 'Para recibir el presupuesto por e-mail, marquen la autorización.',
    'site.ja_marcada': 'Su reunión ya está agendada. Para cambiarla, hablen con Tayná por WhatsApp.', 'site.ocupado': 'Este horario acaba de ser ocupado. Elijan otro.', 'site.nao_encontrado': 'Solicitud no encontrada.',
    'site.nao_sei': 'Todavía no lo sé',
    'orc.base': '{nome} (hasta {n} invitados)', 'orc.prof1': '1 profesional adicional ({c} invitados)', 'orc.profn': '{n} profesionales adicionales ({c} invitados)',
    'orc.dest': 'Destination — fuera de la Región Metropolitana de Recife (+15%)',
    'pdf.titulo': 'Presupuesto previo', 'pdf.emitido': 'Emitido el {d} · válido por {n} días', 'pdf.data': 'Fecha de la boda', 'pdf.local': 'Lugar',
    'pdf.convidados': 'Invitados (aprox.)', 'pdf.servico': 'Servicio elegido', 'pdf.total': 'Total estimado', 'pdf.incluido': 'Qué incluye: {d}.',
    'pdf.referencia': 'Servicios y precios de referencia', 'pdf.seguimos': 'Próximos pasos',
    'pdf.seguimos_txt': 'Este es un presupuesto previo, con precios de referencia (equipo de 2 profesionales, hasta 150 invitados). La propuesta final se cierra en una conversación con Tayná. La fecha queda reservada con el contrato firmado y un 30 % de anticipo; el resto se acuerda directamente con ustedes.',
    'mail.assunto': 'Su presupuesto previo — {s}', 'mail.servicos': 'los servicios de asesoría', 'mail.ola': '¡Hola, {nome}!',
    'mail.alegria': 'Qué alegría recibir su solicitud{quando}{onde}.', 'mail.quando': ' para la boda el <b>{d}</b>',
    'mail.pdf': 'El <b>presupuesto previo</b> de {s} está en el PDF adjunto. La propuesta final y la reserva de la fecha las cierra Tayná con ustedes en una conversación.',
    'mail.botao': 'Hablar con Tayná por WhatsApp', 'mail.carinho': 'Con cariño,<br>Tay',
    'mail.texto': '¡Hola, {nome}! El presupuesto previo de {s} está en el PDF adjunto. Para hablar con Tayná: {link}',
    'whats.tayna': '¡Hola, Tayná! Soy {nome}, pedí un presupuesto en la web{quando} y me gustaría conversar.', 'whats.quando': ' (boda el {d})',
  },
  fr: {
    'entrar.titulo': 'Connexion', 'entrar.sub': 'système de gestion', 'entrar.casal': 'Espace des mariés', 'entrar.email': 'E-mail du contrat',
    'entrar.senha': 'Mot de passe', 'entrar.botao': 'Se connecter',
    'entrar.dica': 'Premier accès : le mot de passe est le <b>CPF/numéro de document du contrat</b> (chiffres uniquement). Vous créerez ensuite votre propre mot de passe.',
    'entrar.equipe': 'équipe de Tayná', 'entrar.google': 'Se connecter avec Google', 'entrar.esqueceu': 'Mot de passe oublié ? Parlez à Tayná.',
    'entrar.so_google': "Mariés : connectez-vous avec le compte Google de l’adresse e-mail indiquée dans le contrat. Pas de Google ? Recevez un lien de connexion par e-mail ci-dessous.", 'entrar.so_provedores': "Mariés : connectez-vous avec le compte Google ou Microsoft (Hotmail, Outlook) de l’adresse e-mail du contrat. Autre adresse ? Recevez un lien de connexion ci-dessous.", 'entrar.microsoft': "Se connecter avec Microsoft", 'entrar.sem_google': "Autre adresse ? Recevoir un lien de connexion", 'entrar.link_enviado': "Si cette adresse figure dans le contrat, nous avons envoyé un lien de connexion. Ouvrez l’e-mail (vérifiez aussi les spams) et touchez « Se connecter ».", 'entrar.link_email': "E-mail du contrat", 'entrar.link_botao': "Envoyer le lien", 'entrar.link_dica': "Sans mot de passe : le lien arrive dans votre boîte et vaut 30 minutes.", 'erro.link_email': "Saisissez une adresse e-mail valide.", 'erro.link_envio': "Impossible d’envoyer l’e-mail pour le moment. Réessayez dans quelques minutes ou parlez-en à Tayná.", 'erro.link_expirou': "Ce lien a expiré ou a déjà été utilisé. Demandez-en un nouveau.", 'link.assunto': "Votre accès à l’espace des mariés – Tayná Alves", 'link.ola': "Bonjour {nome} !", 'link.texto': "Pour entrer dans l’espace des mariés de Lotus, touchez le bouton ci-dessous.", 'link.botao': "Entrer dans l’espace des mariés", 'link.validade': "Le lien vaut {min} minutes et ne peut être utilisé qu’une fois.", 'link.ignorar': "Si vous n’avez rien demandé, ignorez simplement cet e-mail.", 'link.pagina_titulo': "Espace des mariés", 'link.pagina_botao': "Se connecter", 'entrar.ou': 'ou', 'entrar.google_dica': 'Mariés : avec le compte Google de la même adresse e-mail que le contrat. L\'équipe de Tayná se connecte toujours ici.',
    'tarefa.texto': 'Écrivez la tâche.', 'tarefa.limite': 'Limite de tâches atteinte.', 'tarefa.nao_achada': 'Tâche introuvable. Rechargez la page.', 'tarefa.so_suas': 'Vous ne pouvez modifier que les tâches que vous avez créées.',
    'deg.fechada': 'Cette dégustation est terminée. Demandez à Tayná de la rouvrir.', 'deg.nao_achada': 'Dégustation introuvable.', 'deg.tem_notas': 'Cette personne a déjà noté des plats. Demandez à Tayná de la retirer.',
    'conv.fechada': 'La liste des invités est fermée aux modifications (veille du mariage). Parlez-en à Tayná.', 'conv.nao_achado': 'Invité introuvable. Rechargez la page.', 'conv.nome': 'Écrivez le nom de l\'invité.', 'conv.limite': 'La liste a atteint la limite d\'invités.', 'conv.sem_nome': 'Colonne « Nom » introuvable. Copiez aussi la ligne de titres du tableau (Nom, Genre, Catégorie…).', 'conv.nada': 'Aucun nom trouvé dans le texte collé.',
    'entrar.privacidade': 'Confidentialité', 'idioma': 'Langue',
    'nova.titulo': 'Créer un mot de passe', 'nova.bemvindos': 'Bienvenue !', 'nova.area': 'espace des mariés',
    'nova.dica': 'Créez un mot de passe pour vos prochaines visites (8 caractères minimum). Le CPF ne servira plus de mot de passe.',
    'nova.senha': 'Nouveau mot de passe', 'nova.repita': 'Répétez le mot de passe', 'nova.botao': 'Enregistrer et se connecter',
    'erro.credenciais': 'E-mail ou mot de passe incorrect.', 'erro.tentativas': 'Trop de tentatives. Attendez 15 minutes et réessayez.',
    'erro.informe': "Saisissez l'e-mail et le mot de passe.", 'erro.equipe': 'Équipe de Tayná : utilisez « Se connecter avec Google ».', 'erro.origem': 'Origine non autorisée.',
    'erro.expirou': 'Le premier accès a expiré. Reconnectez-vous avec le CPF.', 'erro.curta': 'Le mot de passe doit comporter au moins 8 caractères.',
    'erro.diferentes': 'Les deux mots de passe ne correspondent pas.', 'erro.cpf': 'Le nouveau mot de passe ne peut pas être le CPF.', 'erro.liberado': 'Accès non autorisé.',
    'erro.sessao': 'Session expirée. Reconnectez-vous.',
    'site.nome': 'Indiquez le nom des mariés.', 'site.email': 'Indiquez un e-mail valide.', 'site.data': 'Date du mariage invalide.',
    'site.servico': 'Choisissez un service dans la liste.', 'site.consentimento': "Pour recevoir le devis par e-mail, cochez l'autorisation.",
    'site.ja_marcada': 'Votre rendez-vous est déjà fixé. Pour le modifier, écrivez à Tayná sur WhatsApp.', 'site.ocupado': "Ce créneau vient d'être pris. Choisissez-en un autre.", 'site.nao_encontrado': 'Demande introuvable.',
    'site.nao_sei': 'Je ne sais pas encore',
    'orc.base': "{nome} (jusqu'à {n} invités)", 'orc.prof1': '1 professionnel supplémentaire ({c} invités)', 'orc.profn': '{n} professionnels supplémentaires ({c} invités)',
    'orc.dest': 'Destination — hors de la région métropolitaine de Recife (+15 %)',
    'pdf.titulo': 'Devis préliminaire', 'pdf.emitido': 'Émis le {d} · valable {n} jours', 'pdf.data': 'Date du mariage', 'pdf.local': 'Lieu',
    'pdf.convidados': 'Invités (env.)', 'pdf.servico': 'Service choisi', 'pdf.total': 'Total estimé', 'pdf.incluido': 'Ce qui est inclus : {d}.',
    'pdf.referencia': 'Services et prix de référence', 'pdf.seguimos': 'La suite',
    'pdf.seguimos_txt': "Ceci est un devis préliminaire, avec des prix de référence (équipe de 2 professionnels, jusqu'à 150 invités). La proposition finale est conclue lors d'un échange avec Tayná. La date est réservée à la signature du contrat avec un acompte de 30 % ; le solde est convenu directement avec vous.",
    'mail.assunto': 'Votre devis préliminaire — {s}', 'mail.servicos': "nos services d'organisation", 'mail.ola': 'Bonjour {nome} !',
    'mail.alegria': 'Quelle joie de recevoir votre demande{quando}{onde}.', 'mail.quando': ' pour votre mariage le <b>{d}</b>',
    'mail.pdf': 'Le <b>devis préliminaire</b> pour {s} est dans le PDF joint. Tayná finalisera la proposition et réservera la date avec vous lors d\'un échange.',
    'mail.botao': 'Discuter avec Tayná sur WhatsApp', 'mail.carinho': 'Avec affection,<br>Tay',
    'mail.texto': 'Bonjour {nome} ! Le devis préliminaire pour {s} est dans le PDF joint. Pour parler avec Tayná : {link}',
    'whats.tayna': "Bonjour Tayná ! Je suis {nome}, j'ai demandé un devis sur le site{quando} et j'aimerais en parler.", 'whats.quando': ' (mariage le {d})',
  },
  de: {
    'entrar.titulo': 'Anmelden', 'entrar.sub': 'Verwaltungssystem', 'entrar.casal': 'Bereich für das Brautpaar', 'entrar.email': 'E-Mail aus dem Vertrag',
    'entrar.senha': 'Passwort', 'entrar.botao': 'Anmelden',
    'entrar.dica': 'Erster Zugang: Das Passwort ist die <b>CPF/Ausweisnummer aus dem Vertrag</b> (nur Ziffern). Danach legt ihr ein eigenes Passwort fest.',
    'entrar.equipe': 'Team von Tayná', 'entrar.google': 'Mit Google anmelden', 'entrar.esqueceu': 'Passwort vergessen? Sprecht mit Tayná.',
    'entrar.ou': 'oder', 'entrar.so_google': "Brautpaar: Meldet euch mit dem Google-Konto der E-Mail-Adresse an, die im Vertrag steht. Kein Google? Holt euch unten einen Anmeldelink per E-Mail.", 'entrar.so_provedores': "Brautpaar: Meldet euch mit dem Google- oder Microsoft-Konto (Hotmail, Outlook) der E-Mail-Adresse aus dem Vertrag an. Andere Adresse? Holt euch unten einen Anmeldelink.", 'entrar.microsoft': "Mit Microsoft anmelden", 'entrar.sem_google': "Andere E-Mail? Anmeldelink erhalten", 'entrar.link_enviado': "Wenn diese Adresse im Vertrag steht, haben wir einen Anmeldelink geschickt. Öffnet die E-Mail (auch im Spam nachsehen) und tippt auf „Anmelden“.", 'entrar.link_email': "E-Mail aus dem Vertrag", 'entrar.link_botao': "Anmeldelink senden", 'entrar.link_dica': "Ohne Passwort: Der Link kommt per E-Mail und gilt 30 Minuten.", 'erro.link_email': "Bitte eine gültige E-Mail-Adresse eingeben.", 'erro.link_envio': "Die E-Mail konnte gerade nicht gesendet werden. Versucht es in ein paar Minuten noch einmal oder sprecht mit Tayná.", 'erro.link_expirou': "Dieser Link ist abgelaufen oder wurde schon benutzt. Fordert einen neuen an.", 'link.assunto': "Euer Zugang zum Bereich für das Brautpaar – Tayná Alves", 'link.ola': "Hallo {nome}!", 'link.texto': "Um den Bereich für das Brautpaar in Lotus zu öffnen, tippt auf die Schaltfläche unten.", 'link.botao': "Zum Bereich für das Brautpaar", 'link.validade': "Der Link gilt {min} Minuten und kann nur einmal benutzt werden.", 'link.ignorar': "Wenn ihr das nicht angefordert habt, ignoriert diese E-Mail einfach.", 'link.pagina_titulo': "Bereich für das Brautpaar", 'link.pagina_botao': "Anmelden", 'entrar.google_dica': 'Brautpaar: mit dem Google-Konto derselben E-Mail wie im Vertrag. Das Team von Tayná meldet sich immer hier an.',
    'tarefa.texto': 'Bitte die Aufgabe eintragen.', 'tarefa.limite': 'Maximale Anzahl an Aufgaben erreicht.', 'tarefa.nao_achada': 'Aufgabe nicht gefunden. Bitte Seite neu laden.', 'tarefa.so_suas': 'Ihr könnt nur Aufgaben ändern, die ihr selbst angelegt habt.',
    'deg.fechada': 'Diese Verkostung ist abgeschlossen. Bittet Tayná, sie wieder zu öffnen.', 'deg.nao_achada': 'Verkostung nicht gefunden.', 'deg.tem_notas': 'Diese Person hat schon bewertet. Bittet Tayná, sie zu entfernen.',
    'conv.fechada': 'Die Gästeliste ist geschlossen (Tag vor der Hochzeit). Bitte sprecht mit Tayná.', 'conv.nao_achado': 'Gast nicht gefunden. Bitte Seite neu laden.', 'conv.nome': 'Bitte den Namen des Gastes eintragen.', 'conv.limite': 'Die Gästeliste hat die Höchstzahl erreicht.', 'conv.sem_nome': 'Spalte „Name“ nicht gefunden. Bitte die Kopfzeile der Tabelle mitkopieren (Name, Geschlecht, Kategorie…).', 'conv.nada': 'Im eingefügten Text wurden keine Namen gefunden.',
    'entrar.privacidade': 'Datenschutz', 'idioma': 'Sprache',
    'nova.titulo': 'Passwort erstellen', 'nova.bemvindos': 'Willkommen!', 'nova.area': 'Bereich für das Brautpaar',
    'nova.dica': 'Legt ein Passwort für die nächsten Besuche fest (mindestens 8 Zeichen). Die CPF gilt danach nicht mehr als Passwort.',
    'nova.senha': 'Neues Passwort', 'nova.repita': 'Passwort wiederholen', 'nova.botao': 'Speichern und anmelden',
    'erro.credenciais': 'E-Mail oder Passwort falsch.', 'erro.tentativas': 'Zu viele Versuche. Bitte 15 Minuten warten und erneut versuchen.',
    'erro.informe': 'Bitte E-Mail und Passwort eingeben.', 'erro.equipe': 'Team von Tayná: bitte „Mit Google anmelden“ verwenden.', 'erro.origem': 'Herkunft nicht erlaubt.',
    'erro.expirou': 'Der erste Zugang ist abgelaufen. Bitte erneut mit der CPF anmelden.', 'erro.curta': 'Das Passwort muss mindestens 8 Zeichen haben.',
    'erro.diferentes': 'Die beiden Passwörter stimmen nicht überein.', 'erro.cpf': 'Das neue Passwort darf nicht die CPF sein.', 'erro.liberado': 'Zugang nicht freigegeben.',
    'erro.sessao': 'Sitzung abgelaufen. Bitte erneut anmelden.',
    'site.nome': 'Bitte den Namen des Paares angeben.', 'site.email': 'Bitte eine gültige E-Mail angeben.', 'site.data': 'Ungültiges Hochzeitsdatum.',
    'site.servico': 'Bitte eine Leistung aus der Liste wählen.', 'site.consentimento': 'Um das Angebot per E-Mail zu erhalten, bitte die Zustimmung ankreuzen.',
    'site.ja_marcada': 'Euer Termin ist schon gebucht. Zum Ändern schreibt Tayná bitte per WhatsApp.', 'site.ocupado': 'Dieser Termin wurde gerade vergeben. Bitte einen anderen wählen.', 'site.nao_encontrado': 'Anfrage nicht gefunden.',
    'site.nao_sei': 'Weiß ich noch nicht',
    'orc.base': '{nome} (bis {n} Gäste)', 'orc.prof1': '1 zusätzliche Fachkraft ({c} Gäste)', 'orc.profn': '{n} zusätzliche Fachkräfte ({c} Gäste)',
    'orc.dest': 'Destination — außerhalb der Metropolregion Recife (+15 %)',
    'pdf.titulo': 'Vorläufiges Angebot', 'pdf.emitido': 'Ausgestellt am {d} · gültig für {n} Tage', 'pdf.data': 'Hochzeitsdatum', 'pdf.local': 'Ort',
    'pdf.convidados': 'Gäste (ca.)', 'pdf.servico': 'Gewählte Leistung', 'pdf.total': 'Geschätzte Summe', 'pdf.incluido': 'Enthalten: {d}.',
    'pdf.referencia': 'Leistungen und Richtpreise', 'pdf.seguimos': 'Wie es weitergeht',
    'pdf.seguimos_txt': 'Dies ist ein vorläufiges Angebot mit Richtpreisen (Team aus 2 Fachkräften, bis 150 Gäste). Das endgültige Angebot wird im Gespräch mit Tayná vereinbart. Das Datum wird mit dem unterschriebenen Vertrag und 30 % Anzahlung reserviert; der Rest wird direkt mit euch vereinbart.',
    'mail.assunto': 'Euer vorläufiges Angebot — {s}', 'mail.servicos': 'unsere Hochzeitsplanung', 'mail.ola': 'Hallo {nome}!',
    'mail.alegria': 'Wie schön, eure Anfrage zu erhalten{quando}{onde}.', 'mail.quando': ' für die Hochzeit am <b>{d}</b>',
    'mail.pdf': 'Das <b>vorläufige Angebot</b> für {s} findet ihr im angehängten PDF. Das endgültige Angebot und die Reservierung des Datums besprecht ihr mit Tayná.',
    'mail.botao': 'Mit Tayná auf WhatsApp schreiben', 'mail.carinho': 'Herzliche Grüße,<br>Tay',
    'mail.texto': 'Hallo {nome}! Das vorläufige Angebot für {s} findet ihr im angehängten PDF. Kontakt zu Tayná: {link}',
    'whats.tayna': 'Hallo Tayná! Ich bin {nome}, ich habe auf der Website ein Angebot angefragt{quando} und würde gern sprechen.', 'whats.quando': ' (Hochzeit am {d})',
  },
};

// descrições dos serviços (os nomes são da marca e ficam como estão)
const SERVICOS = {
  te_deixa_tranquila: { en: 'setup supervision', es: 'supervisión del montaje', fr: "supervision de l'installation", de: 'Aufsicht beim Aufbau' },
  necessario: { en: 'wedding day coordination', es: 'ceremonial (coordinación del día)', fr: 'coordination du jour J', de: 'Koordination am Hochzeitstag' },
  sai_na_vassoura: { en: 'event wrap-up', es: 'cierre del evento', fr: "clôture de l'événement", de: 'Abschluss der Veranstaltung' },
  dia_d: { en: 'setup supervision, wedding day coordination and event wrap-up', es: 'supervisión del montaje, ceremonial y cierre del evento', fr: "supervision de l'installation, coordination du jour J et clôture de l'événement", de: 'Aufsicht beim Aufbau, Koordination am Hochzeitstag und Abschluss der Veranstaltung' },
  empurraozinho: { en: 'strategic planning support "Empurrãozinho"', es: 'asesoría estratégica "Empurrãozinho"', fr: 'accompagnement stratégique « Empurrãozinho »', de: 'strategische Planungshilfe „Empurrãozinho“' },
  essencial: { en: 'full wedding planning "O Essencial" with setup supervision', es: 'asesoría completa "O Essencial" con supervisión del montaje', fr: "organisation complète « O Essencial » avec supervision de l'installation", de: 'komplette Hochzeitsplanung „O Essencial“ mit Aufsicht beim Aufbau' },
  so_vou_pra_casar: { en: 'full wedding planning "Só Vou Pra Casar" with setup supervision, day-of coordination, stage production and event wrap-up', es: 'asesoría completa "Só Vou Pra Casar" con supervisión del montaje, ceremonial, producción de escenario y cierre del evento', fr: "organisation complète « Só Vou Pra Casar » avec supervision de l'installation, coordination du jour J, production de scène et clôture de l'événement", de: 'komplette Hochzeitsplanung „Só Vou Pra Casar“ mit Aufsicht beim Aufbau, Koordination am Hochzeitstag, Bühnenproduktion und Abschluss der Veranstaltung' },
};

function t(l, chave, p = {}) {
  const lang = valido(l) || 'pt';
  const s = (T[lang] && T[lang][chave]) ?? T.pt[chave] ?? chave;
  return String(s).replace(/\{(\w+)\}/g, (m, k) => (p[k] !== undefined ? p[k] : m));
}
const descricaoServico = (id, padrao, l) => (l && l !== 'pt' && SERVICOS[id] && SERVICOS[id][l]) || padrao;

let CRON = null;
const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
/** Atividade do cronograma no idioma (sem tradução: o texto original). */
function tarefa(texto, l) {
  if (!l || l === 'pt' || !texto) return texto;
  if (!CRON) {
    CRON = new Map();
    try {
      const j = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'templates', 'traducoes', 'cronograma.json'), 'utf8'));
      for (const [pt, v] of Object.entries(j)) if (!pt.startsWith('_')) CRON.set(norm(pt), v);
    } catch { /* sem arquivo: fica em português */ }
  }
  const v = CRON.get(norm(texto));
  return (v && v[l]) || texto;
}

// espaço comum no lugar do espaço fino (o francês usa U+202F, que a fonte do PDF não tem)
const moeda = (v, l = 'pt') => `R$ ${Number(v || 0).toLocaleString(LOCALE[valido(l) || 'pt'], { minimumFractionDigits: 2, maximumFractionDigits: 2 }).replace(/[\u202f\u00a0]/g, ' ')}`;
function data(iso, l = 'pt', opcoes = { day: '2-digit', month: 'long', year: 'numeric' }) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
  if (!m) return '';
  if ((valido(l) || 'pt') === 'pt' && !opcoes.month) return `${m[3]}/${m[2]}/${m[1]}`;
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], 12)).toLocaleDateString(LOCALE[valido(l) || 'pt'], { ...opcoes, timeZone: 'UTC' }).replace(/[\u202f\u00a0]/g, ' ');
}

/** Seletor de idioma (links) para as páginas do servidor. */
function seletorHtml(atual, caminho = '') {
  return IDIOMAS.map((l) => (l === atual ? `<b>${l.toUpperCase()}</b>` : `<a href="${caminho}?idioma=${l}" lang="${l}" title="${NOMES[l]}">${l.toUpperCase()}</a>`)).join(' · ');
}

module.exports = { IDIOMAS, NOMES, LOCALE, COOKIE, valido, escolher, cookieIdioma, t, tarefa, descricaoServico, moeda, data, seletorHtml };
