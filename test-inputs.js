// Every string of up to 6 characters over an alphabet covering all structural cases,
// with `r` standing for any other character
const inputs = [''];
for (const input of inputs) {
  if (input.length < 6) {
    inputs.push(...['\\', 'n', 'r', '\n'].map(char => input + char));
  }
}

module.exports = inputs;
