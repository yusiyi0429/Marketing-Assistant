import java.io.BufferedWriter;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

import org.apache.jena.ontology.OntModel;
import org.apache.jena.rdf.model.Model;
import org.apache.jena.rdf.model.ModelFactory;
import org.apache.jena.rdf.model.Property;
import org.apache.jena.rdf.model.RDFNode;
import org.apache.jena.rdf.model.Resource;
import org.apache.jena.rdf.model.Statement;
import org.apache.jena.rdf.model.StmtIterator;
import org.apache.jena.riot.RDFDataMgr;

import openllet.jena.PelletInfGraph;
import openllet.jena.PelletReasonerFactory;

/**
 * M5 对照实验的在线部分：模拟“来电时只对这一位客户推理”。
 * 每位客户新建一个模型（本体 + 规则 + 这位客户和他的持有），挂上 Openllet 推理，取出 suitableFor。
 * 这是最直接的做法，没有复用推理机里已装好的规则。
 *
 * 用法：java -cp 'lib/*:classes' PelletOnline <tbox.ttl> <rules.ttl> <abox.nt> <预热人数> <计时人数> <结果文件>
 */
public class PelletOnline {
  static final String NS = "https://example.org/bank-marketing#";
  static final String CUST = "https://example.org/bank-marketing/customer/";

  public static void main(String[] a) throws Exception {
    Model schema = ModelFactory.createDefaultModel();
    RDFDataMgr.read(schema, a[0]);
    RDFDataMgr.read(schema, a[1]);
    Model all = ModelFactory.createDefaultModel();
    RDFDataMgr.read(all, a[2]);
    int warm = Integer.parseInt(a[3]), timed = Integer.parseInt(a[4]);
    Property holds = all.getProperty(NS + "holds");
    Property suit = all.getProperty(NS + "suitableFor");
    double[] ms = new double[timed];
    long pairs = 0;
    try (BufferedWriter w = Files.newBufferedWriter(Paths.get(a[5]), StandardCharsets.UTF_8)) {
      for (int i = 0; i < warm + timed; i++) {
        Resource c = all.getResource(CUST + (i + 1));
        long t = System.nanoTime();
        Model data = ModelFactory.createDefaultModel();
        data.add(schema);
        List<Statement> own = all.listStatements(c, null, (RDFNode) null).toList();
        data.add(own);
        for (Statement s : own) if (s.getPredicate().equals(holds)) data.add(all.listStatements(s.getObject().asResource(), null, (RDFNode) null));
        OntModel m = ModelFactory.createOntologyModel(PelletReasonerFactory.THE_SPEC, data);
        ((PelletInfGraph) m.getGraph()).prepare();
        List<String> got = new ArrayList<>();
        StmtIterator it = m.listStatements(c, suit, (RDFNode) null);
        while (it.hasNext()) { String ou = it.next().getObject().asResource().getURI(); got.add(ou.substring(ou.indexOf('#') + 1)); }
        double d = (System.nanoTime() - t) / 1e6;
        m.close();
        if (i >= warm) {
          ms[i - warm] = d;
          for (String k : got) { w.write((i + 1) + "\t" + k + "\n"); pairs++; }
        }
      }
    }
    double[] s = ms.clone();
    Arrays.sort(s);
    System.out.println("{\"schema_triples\":" + schema.size() + ",\"warmup\":" + warm + ",\"timed\":" + timed + ",\"first_timed_id\":" + (warm + 1)
        + ",\"median_ms\":" + r1(s[timed / 2]) + ",\"p95_ms\":" + r1(s[(int) (timed * 0.95)]) + ",\"max_ms\":" + r1(s[timed - 1]) + ",\"pairs\":" + pairs + "}");
    System.out.flush();
    Runtime.getRuntime().halt(0);
  }

  static double r1(double x) { return Math.round(x * 10) / 10.0; }
}
