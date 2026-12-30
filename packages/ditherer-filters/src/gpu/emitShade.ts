// Small expression emitter for shaderFilter's built-in shade() functions.
// Only sources selected by the fixed effect registry get here. It never
// processes custom shader text. Unknown syntax keeps the WebGL executor.
// We need the vector widths for GLSL's scalar overloads of step, clamp, etc.
type Value = { text: string; width: number; boolean?: boolean };
const primitives = new Map(
  Object.entries({
    float: "f32",
    int: "i32",
    bool: "bool",
    vec2: "vec2f",
    vec3: "vec3f",
    vec4: "vec4f",
    uint: "u32",
    sampler2D: "texture_2d<f32>",
    ivec2: "vec2i",
    uvec2: "vec2u",
    uvec4: "vec4u",
    mat2: "mat2x2f",
    bvec2: "vec2<bool>",
    bvec3: "vec3<bool>",
  }),
);
const widthOf = (name: string) => Number(name.match(/vec([234])/)?.[1] ?? 1);
const priority = new Map<string, number>();
["||", "&&", "|", "^", "&", "== !=", "< > <= >=", ">> <<", "+ -", "* / %"].forEach((row, i) => {
  for (const token of row.split(" ")) priority.set(token, i + 1);
});

const common = new Map(
  Object.entries({
    at: 4,
    was: 4,
    flowAt: 4,
    heading: 1,
    painted: 4,
    nearAt: 1,
    normalAt: 3,
    hash: 1,
    hash2: 2,
    raw: 4,
    src: 3,
    area: 3,
    noise: 1,
    fbm: 1,
    inside: 1,
    turn: 1,
  }),
);
const sameWidth = new Set(
  "abs sign sin cos tan log log2 exp exp2 sqrt radians asin round floor ceil fract normalize reflect mix pow cross refract acos fwidth".split(
    " ",
  ),
);
const broadcast = new Set("step smoothstep clamp min max mod".split(" "));

type Signature = { width: number; out: number[] };
function call(name: string, args: Value[], functions: Map<string, Signature>): Value {
  let code = name,
    width = 1;
  const values = args.map((a) => a.text);
  const fn = functions.get(name);
  if (name === "texelFetch") return { text: `textureLoad(${values.join(",")})`, width: 4 };
  if (name === "texture" || name === "textureLod") {
    if (values[0] === "feedback") return { text: `previousPixel(${values[1]})`, width: 4 };
    const sampler = values[0] === "state" ? "heightSampler" : "filtering";
    return {
      text: `textureSampleLevel(${values[0]},${sampler},${values[1]},${values[2] ?? "0.0"})`,
      width: 4,
    };
  }
  if (name === "lessThan" || name === "lessThanEqual" || name === "greaterThanEqual") {
    const comparison = name === "lessThan" ? "<" : name === "lessThanEqual" ? "<=" : ">=";
    return { text: `(${values[0]}${comparison}${values[1]})`, width: args[0].width, boolean: true };
  }
  if (name === "mix" && args[2].boolean)
    return { text: `select(${values.join(",")})`, width: args[0].width };
  if (primitives.has(name)) {
    code = primitives.get(name)!;
    width = widthOf(name);
    // GLSL freely converts integer arguments in vector constructors.
    if (name.startsWith("vec"))
      for (const [i, a] of args.entries()) if (a.width === 1) values[i] = "f32(" + a.text + ")";
  } else if (fn || common.has(name)) {
    code = "fx_" + name;
    width = fn?.width ?? common.get(name)!;
    for (const i of fn?.out ?? []) values[i] = "&" + values[i];
  } else if (broadcast.has(name)) {
    width = Math.max(...args.map((a) => a.width));
    if (width > 1)
      for (const [i, a] of args.entries())
        if (a.width === 1) values[i] = "vec" + width + "f(" + a.text + ")";
    if (name === "mod") code = "fx_mod" + width;
  } else if (sameWidth.has(name)) width = args[0].width;
  else if (name === "atan") code = args.length === 2 ? "atan2" : "atan";
  else if (!["length", "lum", "distance", "dot", "any", "all"].includes(name)) throw Error(name);
  return { text: `${code}(${values.join(",")})`, width };
}

function translate(source: string, inputs: ReadonlyMap<string, Value>, output: number) {
  const types = new Map(primitives);
  const fields = new Map<string, number>();
  const tokens =
    source
      .replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, " ")
      .match(
        /[a-zA-Z_]\w*|0x[0-9a-fA-F]+u?|(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?u?|\+\+|--|&&|\|\||>>|<<|[-+*/!=<>^]=|\S/g,
      ) ?? [];
  let at = 0;
  const peek = () => tokens[at];
  function take(expected?: string) {
    const token = tokens[at++];
    if (!token || (expected !== undefined && token !== expected))
      throw Error("Expected " + expected + ", found " + token);
    return token;
  }
  function eat(token: string) {
    if (peek() !== token) return false;
    at++;
    return true;
  }
  function identifier() {
    const name = take();
    if (!/^[A-Za-z_]\w*$/.test(name)) throw Error(name);
    return name;
  }
  function type() {
    const kind = types.get(take());
    if (!kind) throw Error("type");
    return kind;
  }
  const functions = new Map<string, Signature>();
  let variables = new Map<string, Value>(inputs);
  variables.set("seen", { text: "fx_alpha", width: 1 });
  variables.set("high", { text: "fx_high", width: 1 });
  variables.set("PI", { text: "3.14159265", width: 1 });

  function primary(): Value {
    const token = take();
    if (token === "-" || token === "!") {
      const next = primary();
      return { text: `(${token}${next.text})`, width: next.width };
    }
    let result: Value;
    if (token === "(") {
      result = expression();
      take(")");
    } else if (/^[.\d]/.test(token) || token === "true" || token === "false") {
      result = { text: token, width: 1 };
    } else if (eat("(")) {
      const values: Value[] = [];
      if (!eat(")")) {
        do {
          values.push(expression());
        } while (eat(","));
        take(")");
      }
      result = call(token, values, functions);
    } else {
      const value = variables.get(token);
      if (!value) throw Error(token);
      result = value;
    }
    while (peek() === "." || peek() === "[") {
      if (eat(".")) {
        const components = take();
        if (fields.has(components)) {
          result = { text: `${result.text}.v_${components}`, width: fields.get(components)! };
          continue;
        }
        if (!/^(?:[xyzw]+|[rgba]+)$/.test(components)) throw Error(components);
        result = { text: `${result.text}.${components}`, width: components.length };
      } else {
        take("[");
        result = { text: `${result.text}[${expression().text}]`, width: result.width };
        take("]");
      }
    }
    return result;
  }
  function expression(level = 0): Value {
    let left = primary();
    while ((priority.get(peek()) ?? 0) > level) {
      const op = take();
      const right = expression(priority.get(op));
      const b =
        op === ">>" || op === "<<"
          ? left.width > 1
            ? `vec${left.width}u(${right.text})`
            : `u32(${right.text})`
          : right.text;
      const text = `(${left.text} ${op} ${b})`;
      // GLSL compares vectors as a whole. WGSL compares each component.
      left =
        left.width > 1 && (op === "==" || op === "!=")
          ? { text: `${op === "==" ? "all" : "any"}(${text})`, width: 1, boolean: true }
          : { text, width: Math.max(left.width, right.width) };
    }
    if (!level && eat("?")) {
      const yes = expression();
      take(":");
      const no = expression();
      left = { text: `select(${no.text},${yes.text},${left.text})`, width: yes.width };
    }
    return left;
  }
  function declaration() {
    const constant = eat("const");
    const kind = type();
    let result = "";
    do {
      const name = identifier();
      let declared = kind,
        value = "";
      if (eat("[")) {
        const length = take();
        take("]");
        declared = `array<${kind},${length}>`;
        if (eat("=")) {
          if (type() !== kind) throw Error("array type");
          take("[");
          eat(length);
          take("]");
          take("(");
          const items: string[] = [];
          do {
            items.push(expression().text);
          } while (eat(","));
          take(")");
          value = `=${declared}(${items.join(",")})`;
        }
      } else if (eat("=")) value = "=" + expression().text;
      const text = "v_" + name;
      variables.set(name, { text, width: widthOf(kind), boolean: kind.includes("bool") });
      result += `${constant ? "const" : "var"} ${text}:${declared} ${value};\n`;
    } while (eat(","));
    take(";");
    return result;
  }

  function block(): string {
    const outer = variables;
    variables = new Map(outer);
    let body = "{\n";
    if (eat("{")) {
      while (!eat("}")) body += statement();
    } else body += statement();
    variables = outer;
    return body + "}\n";
  }
  function statement(): string {
    if (peek() === "{") return block();
    if (peek() === "const" || types.has(peek())) return declaration();
    if (eat("if")) {
      take("(");
      const condition = expression().text;
      take(")");
      return `if(${condition})${block()}` + (eat("else") ? "else" + block() : "");
    }
    if (eat("for")) {
      // Only statically bounded, ascending integer loops.
      take("(");
      take("int");
      const name = identifier();
      take("=");
      let from: string, minimum: number;
      if (/^[A-Za-z_]/.test(peek())) {
        const condition = expression(1).text;
        take("?");
        const yes = Number(take());
        take(":");
        const no = Number(take());
        if (!Number.isInteger(yes) || !Number.isInteger(no) || Math.max(yes, no) > 1024)
          throw Error("loop");
        minimum = Math.min(yes, no);
        from = `select(${no},${yes},${condition})`;
      } else {
        minimum = (eat("-") ? -1 : 1) * Number(take());
        from = String(minimum);
      }
      take(";");
      take(name);
      const op = take(),
        to = Number(take());
      if (
        !["<", "<="].includes(op) ||
        !Number.isInteger(minimum) ||
        !Number.isInteger(to) ||
        Math.abs(minimum) > 1024 ||
        to > 1024 ||
        to - minimum > 1024
      )
        throw Error("loop");
      take(";");
      take(name);
      let step = 1;
      if (!eat("++")) {
        take("+=");
        step = Number(take());
      }
      if (!Number.isInteger(step) || step < 1 || step > 1024) throw Error("step");
      take(")");
      const outer = variables,
        text = "v_" + name;
      variables = new Map(outer).set(name, { text, width: 1 });
      const body = block();
      variables = outer;
      return `for(var ${text}:i32=${from};${text}${op}${to};${text}+=${step})${body}`;
    }
    let result = "";
    if (peek() === "continue" || peek() === "break") result = take();
    else if (eat("return")) result = "return " + expression().text;
    else {
      const place = primary();
      const op = take();
      if (!["=", "+=", "-=", "*=", "/=", "^="].includes(op)) throw Error(op);
      const rhs = expression();
      if (place.text.endsWith(".yz") && op === "=") {
        const ref = place.text.slice(0, -3);
        result = ref + "=vec3f(" + ref + ".x," + rhs.text + ")";
      } else if (place.text.endsWith(".xy") && op === "=") {
        const ref = place.text.slice(0, -3);
        result = ref + "=vec3f(" + rhs.text + "," + ref + ".z)";
      } else result = place.text + op + rhs.text;
    }
    take(";");
    return result + ";\n";
  }
  let code = `fn fx_mod1(a:f32,b:f32)->f32{return a-b*floor(a/b);}
fn fx_mod2(a:vec2f,b:vec2f)->vec2f{return a-b*floor(a/b);}
fn fx_mod3(a:vec3f,b:vec3f)->vec3f{return a-b*floor(a/b);}
`;
  while (at < tokens.length) {
    if (eat("struct")) {
      const name = identifier();
      take("{");
      code += "struct fx_" + name + "{";
      while (!eat("}")) {
        const kind = type(),
          field = identifier();
        fields.set(field, widthOf(kind));
        code += `v_${field}:${kind},`;
        take(";");
      }
      take(";");
      code += "}\n";
      functions.set(name, { width: 1, out: [] });
      types.set(name, "fx_" + name);
      continue;
    }
    if (peek() === "const") {
      code += declaration();
      continue;
    }
    const out = type(),
      name = identifier();
    if (eat(";")) {
      variables.set(name, { text: "v_" + name, width: widthOf(out) });
      code += `var<private> v_${name}:${out};\n`;
      continue;
    }
    take("(");
    const params: string[] = [],
      outputs: number[] = [];
    const outer = variables;
    variables = new Map(outer);
    let start = "";
    if (!eat(")")) {
      do {
        const byReference = eat("out");
        const kind = type(),
          parameter = identifier();
        if (byReference) {
          outputs.push(params.length);
          params.push(`a_${parameter}:ptr<function,${kind}>`);
          variables.set(parameter, { text: `(*a_${parameter})`, width: widthOf(kind) });
          continue;
        }
        params.push(`a_${parameter}:${kind}`);
        if (kind === "texture_2d<f32>") {
          variables.set(parameter, { text: `a_${parameter}`, width: 4 });
          continue;
        }
        const text = "v_" + parameter;
        variables.set(parameter, { text, width: widthOf(kind) });
        // GLSL arguments are writable local copies.
        start += `var ${text}=a_${parameter};\n`;
      } while (eat(","));
      take(")");
    }
    const body = block();
    code += `fn fx_${name}(${params.join(",")})->${out}{\n${start}${body.slice(1)}`;
    variables = outer;
    functions.set(name, { width: widthOf(out), out: outputs });
  }
  if (functions.get("shade")?.width !== output) throw Error("missing shade");
  return code;
}

export function emitShade(source: string, inputs: ReadonlyMap<string, Value>) {
  try {
    return translate(source, inputs, 3);
  } catch {
    return null;
  }
}

// Full-screen passes use normalized UVs and return a complete RGBA color.
// shaderFilter's shade() uses pixel coordinates and returns RGB instead.
export function emitFragment(source: string, inputs: ReadonlyMap<string, Value>) {
  const main = source
    .replace(
      /#version 300 es|precision highp (?:float|int|sampler2D);|in vec2 v_uv;|out vec4 fragColor;|uniform\s+\w+\s+\w+(?:\[\d+\])?;/g,
      " ",
    )
    .replace(/void\s+main\s*\(\s*\)\s*\{/, "vec4 shade(vec2 v_uv){vec4 fragColor;")
    .replace(/\bgl_FragCoord\.xy\b/g, "(v_uv*u_res)")
    .replace(/return\s*;/g, "return fragColor;")
    .replace(/}\s*$/, "return fragColor;}");
  try {
    return (
      `
fn hasDepth()->bool{return false;}
fn fx_src(p:vec2f)->vec3f{return src(p);}
var<private> fx_pass:u32;
@fragment fn effect(in:Quad)->@location(0) vec4f{fx_pass=in.passIndex;return fx_shade(in.uv);}
` + translate(main, inputs, 4)
    );
  } catch {
    return null;
  }
}
