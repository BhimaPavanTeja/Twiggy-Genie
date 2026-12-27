import app from './api/index.js'
app.listen(Number(process.env.PORT || 3000), () =>
  console.log('Twiggy listening on', process.env.PORT || 3000),
)
